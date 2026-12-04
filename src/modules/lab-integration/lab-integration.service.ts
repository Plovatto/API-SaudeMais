import { randomBytes, randomUUID } from 'node:crypto';
import type { IntegrationScope } from '../../database/schema/integration-clients.js';
import { runAfterCommit, type AfterCommit, type Transaction } from '../../database/pg-client.js';
import { AppError, conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import { recordAudit, type Actor, type AuditActor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import { sha256Hex } from '../../lib/hash.js';
import { inspectImage } from '../../lib/image-validation.js';
import { withConstraintConflicts } from '../../lib/constraint-conflicts.js';
import { refuseExampleEscalation } from '../../lib/example-account.js';
import type { Pagination } from '../../lib/pagination.js';
import { retryOnDeadlock } from '../../lib/pg-errors.js';
import { CLINIC_TIME_ZONE, dayRangeIn, instantOfWallClock, MINUTE } from '../../lib/time.js';
import { flagAgainstRange } from '../exam-results/reference-range.js';
import { recordResult } from '../bookings/bookings.repository.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { TOUCH_INTERVAL } from '../users/user.service.js';
import { createSessionToken, hashToken, isWellFormedToken } from '../users/user.token.js';
import {
  clientConflicts,
  clientNotFound,
  examNotFound,
  imageChecksumMismatch,
  imageInvalid,
  imageNotUploaded,
  imagesNeedReport,
  imagesUnavailable,
  issuedInFuture,
  notEligible,
  resultConflicts,
  wrongFormat,
} from './lab-integration.messages.js';
import type {
  CreateClientInput,
  CreatedClient,
  ImageUpload,
  ImageUploadRequest,
  IntegrationClient,
  ResultInput,
  ResultReceipt,
  Worklist,
} from './lab-integration.model.js';
import { MAX_IMAGE_BYTES } from './lab-integration.model.js';
import type { LabIntegrationRepository } from './lab-integration.repository.js';

const ISSUED_AT_SKEW = 5 * MINUTE;
const UPLOAD_TTL_SECONDS = 600;
const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' } as const;
const API_KEY_PREFIXES: Record<IntegrationScope, string> = { lab: 'slab', signature: 'ssig' };
const API_KEY_PATTERN = /^(slab|ssig)_[0-9a-f]{8}_(.+)$/;

interface Publication {
  receipt: ResultReceipt;
  afterCommit?: AfterCommit;
}

interface Publisher {
  clientId: string;
  ip: string | null;
}

function newApiKey(scope: IntegrationScope) {
  const keyPrefix = randomBytes(4).toString('hex');
  const apiKey = `${API_KEY_PREFIXES[scope]}_${keyPrefix}_${createSessionToken().token}`;
  return { keyPrefix, apiKey, apiKeyHash: hashToken(apiKey) };
}

function payloadOf(
  kind: keyof typeof wrongFormat,
  { items, report, images }: Pick<ResultInput, 'items' | 'report' | 'images'>,
) {
  if (kind === 'lab' && items) {
    if (images) throw unprocessableField(imagesNeedReport);
    return { items: items.map(flagAgainstRange) };
  }
  if (kind === 'imaging' && report !== undefined) return images ? { report, images } : { report };
  throw unprocessableField(wrongFormat[kind]);
}

const imagePrefix = (examCode: string) => `exam-results/${examCode}/`;

export class LabIntegrationService {
  constructor(
    private readonly repository: LabIntegrationRepository,
    private readonly notifications: NotificationsService,
    private readonly clock: Clock,
    private readonly storage?: ObjectStorage,
  ) {}

  clientPage(pagination: Pagination) {
    return this.repository.clientPage(pagination);
  }

  async createClient({ name, scope }: CreateClientInput, actor: AuditActor): Promise<CreatedClient> {
    refuseExampleEscalation(actor.actorId);
    const { apiKey, ...key } = newApiKey(scope);
    const client = await withConstraintConflicts(
      () => this.repository.createClient({ name, scope, ...key, createdAt: this.clock.now() }, actor),
      clientConflicts,
    );
    return { ...client, apiKey };
  }

  async revokeClient(id: string, actor: Actor): Promise<IntegrationClient> {
    refuseExampleEscalation(actor.actorId);
    const client = await this.repository.revokeClient(id, actor, this.clock.now());
    if (!client) throw notFound(clientNotFound);
    return client;
  }

  async authenticate(apiKey: string, scope: IntegrationScope): Promise<string | null> {
    const [, prefix, secret] = API_KEY_PATTERN.exec(apiKey) ?? [];
    if (prefix !== API_KEY_PREFIXES[scope] || !secret || !isWellFormedToken(secret)) return null;
    const client = await this.repository.activeClient(hashToken(apiKey), scope);
    if (!client) return null;
    const now = this.clock.now();
    if (!client.lastUsedAt || now.getTime() - client.lastUsedAt.getTime() >= TOUCH_INTERVAL) {
      await this.repository.touchClient(client.id, now);
    }
    return client.id;
  }

  worklist(date: string): Promise<Worklist> {
    const day = dayRangeIn(CLINIC_TIME_ZONE, instantOfWallClock(CLINIC_TIME_ZONE, Date.parse(date)));
    return this.repository.worklist(day, this.clock.now());
  }

  async requestImageUpload({ examCode, contentType, sizeBytes }: ImageUploadRequest): Promise<ImageUpload> {
    const storage = this.requireStorage();
    const now = this.clock.now();
    const exam = await this.repository.examOf(examCode, now);
    if (!exam) throw notFound(examNotFound);
    if (!exam.eligible) throw unprocessableField(notEligible);
    if (exam.kind !== 'imaging') throw unprocessableField(imagesNeedReport);
    const objectKey = `${imagePrefix(examCode)}${randomUUID()}.${IMAGE_EXTENSIONS[contentType]}`;
    return {
      objectKey,
      uploadUrl: await storage.presignUpload(objectKey, contentType, sizeBytes, UPLOAD_TTL_SECONDS),
      headers: { 'Content-Type': contentType },
      expiresAt: new Date(now.getTime() + UPLOAD_TTL_SECONDS * 1000).toISOString(),
    };
  }

  async publish(input: ResultInput, publisher: Publisher): Promise<ResultReceipt> {
    await this.confirmImages(input);
    const { receipt, afterCommit } = await withConstraintConflicts(
      () => retryOnDeadlock(() => this.repository.transaction((tx) => this.receive(tx, input, publisher))),
      resultConflicts,
    );
    runAfterCommit(afterCommit);
    return receipt;
  }

  private requireStorage(): ObjectStorage {
    if (!this.storage) throw new AppError(503, 'IMAGES_UNAVAILABLE', imagesUnavailable);
    return this.storage;
  }

  private async confirmImages({ examCode, images }: ResultInput): Promise<void> {
    if (!images) return;
    const storage = this.requireStorage();
    for (const image of images) {
      const stored = image.objectKey.startsWith(imagePrefix(examCode)) ? await storage.inspect(image.objectKey) : null;
      if (stored?.sizeBytes !== image.sizeBytes || stored.contentType !== image.contentType) {
        throw unprocessableField(imageNotUploaded);
      }
      const data = await storage.read(image.objectKey, MAX_IMAGE_BYTES).catch(() => null);
      if (data?.length !== image.sizeBytes) throw unprocessableField(imageNotUploaded);
      if (sha256Hex(data) !== image.sha256) throw unprocessableField(imageChecksumMismatch);
      if (!(await inspectImage(data, image.contentType))) throw unprocessableField(imageInvalid);
    }
  }

  private async receive(
    tx: Transaction,
    { externalId, examCode, status, issuedAt, ...content }: ResultInput,
    { clientId, ip }: Publisher,
  ): Promise<Publication> {
    const now = this.clock.now();
    if (Date.parse(issuedAt) > now.getTime() + ISSUED_AT_SKEW) throw unprocessableField(issuedInFuture);
    const exam = await this.repository.lockExam(tx, examCode, now);
    if (!exam) throw notFound(examNotFound);
    if (!exam.eligible) throw unprocessableField(notEligible);
    const payload = payloadOf(exam.kind, content);
    const existing = await this.repository.resultOf(tx, exam.id);
    if (existing && (existing.clientId !== clientId || existing.externalId !== externalId)) {
      throw conflictError(resultConflicts.otherResult);
    }
    const latest = existing && (await this.repository.latestVersion(tx, existing.id, payload));
    if (latest?.same) return { receipt: { examCode, externalId, version: latest.version, outcome: 'unchanged' } };
    if (latest && status === 'final') throw conflictError(resultConflicts.final);
    if (!latest && status === 'amended') throw conflictError(resultConflicts.notPublished);
    const version = (latest?.version ?? 0) + 1;
    const resultId =
      existing?.id ??
      (await this.repository.createResult(tx, { bookingId: exam.id, clientId, externalId, createdAt: now }));
    await this.repository.addVersion(tx, {
      resultId,
      version,
      status,
      issuedAt: new Date(issuedAt),
      receivedAt: now,
      payload,
    });
    const completed = await recordResult(tx, exam.id, now);
    await recordAudit(tx, {
      actorType: 'integration',
      actorId: clientId,
      action: version === 1 ? 'exam_result.created' : 'exam_result.amended',
      entityType: 'exam_result',
      entityId: resultId,
      metadata: { bookingId: exam.id, version, status },
      ip,
    });
    const afterCommit = await this.notifications.notify(
      tx,
      completed.map((booking) => ({
        userId: booking.patientId,
        audienceRole: 'patient' as const,
        type: 'exam_result_available' as const,
        bookingId: booking.id,
        params: { startsAt: booking.startsAt.toISOString() },
      })),
    );
    return { receipt: { examCode, externalId, version, outcome: version === 1 ? 'created' : 'amended' }, afterCommit };
  }
}
