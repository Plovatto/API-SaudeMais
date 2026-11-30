import { AppError } from '../../lib/app-error.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { civilDateIn, CLINIC_TIME_ZONE, DAY, MINUTE } from '../../lib/time.js';
import type { DemoCertificateAuthority } from '../../sign-simulator/provider.js';
import { completeAppointmentSchema } from '../appointments/appointments.model.js';
import type { AppointmentsService } from '../appointments/appointments.service.js';
import { issueDocumentSchema } from '../clinical-documents/clinical-documents.model.js';
import type { ClinicalDocumentsService } from '../clinical-documents/clinical-documents.service.js';
import { allergyInput, medicationInput, problemInput } from '../clinical-lists/clinical-lists.model.js';
import type { ClinicalListsService, Writer } from '../clinical-lists/clinical-lists.service.js';
import { MAX_SIGNATURE_REQUESTS } from '../document-signing/document-signing.model.js';
import type { DocumentSigningService } from '../document-signing/document-signing.service.js';
import {
  DEMO_CHARTS,
  DEMO_VISITS,
  EXAMPLE_PATIENT_DOCUMENTS,
  type DemoChart,
  type DemoDocument,
  type DemoVisit,
} from './seed.clinical-data.js';
import { SAMPLE_BOOKINGS } from './seed.data.js';
import type { SeedRepository } from './seed.repository.js';
import { historyEvents, sampleStart } from './seed.schedule.js';

const SLOT = 30 * MINUTE;
const SLOT_ATTEMPTS = 4;

export interface DemoSigner {
  authority: DemoCertificateAuthority;
  clientId: string;
}

export interface DemoDoctor {
  id: string;
  specialtyId: string;
  unitId: string;
  durationMin: number;
}

export interface ClinicalDemoScope {
  doctor: DemoDoctor;
  examplePatientId: string;
  examTypeIds: ReadonlyMap<string, string>;
  signer: (() => Promise<DemoSigner | undefined>) | undefined;
}

interface ClinicalDemoDeps {
  repository: SeedRepository;
  appointments: Pick<AppointmentsService, 'step' | 'record'>;
  clinicalLists: ClinicalListsService;
  documents: Pick<ClinicalDocumentsService, 'issue'>;
  signing: Pick<DocumentSigningService, 'requests' | 'submit'>;
  clock: Clock;
}

export class ClinicalDemo {
  private readonly warnings: string[] = [];

  constructor(private readonly deps: ClinicalDemoDeps) {}

  async populate(scope: ClinicalDemoScope): Promise<string[]> {
    const toSign: string[] = [];
    const actor = { actorId: scope.doctor.id, ip: null };
    for (const visit of DEMO_VISITS) {
      await this.attempt(`Demo visit of ${visit.patient}`, () => this.visit(scope, visit, toSign));
    }
    await this.exampleDocuments(scope.examplePatientId, actor, toSign);
    for (const chart of DEMO_CHARTS) {
      await this.attempt(`Demo chart of ${chart.patient}`, () => this.chart(actor, chart));
    }
    await this.sign(toSign, scope.signer);
    return this.warnings.splice(0);
  }

  private async attempt(label: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      this.warnings.push(`${label} incomplete: ${error.code}`);
    }
  }

  private startsOf({ slot, step }: DemoVisit, now: Date): Date[] {
    if (!('fromNowMin' in slot)) return [sampleStart(now, slot)];
    const first = Math.floor(now.getTime() / SLOT) * SLOT + slot.fromNowMin * MINUTE;
    const shift = step === 'confirmed' ? SLOT : -SLOT;
    return Array.from({ length: SLOT_ATTEMPTS }, (_, attempt) => new Date(first + attempt * shift));
  }

  private async book(doctor: DemoDoctor, visit: DemoVisit, patientId: string, now: Date) {
    const specialty = visit.specialty ? await this.deps.repository.specialtyNamed(visit.specialty) : undefined;
    for (const startsAt of this.startsOf(visit, now)) {
      const endsAt = new Date(startsAt.getTime() + doctor.durationMin * MINUTE);
      const id = await this.deps.repository.createBooking({
        booking: {
          kind: 'appointment',
          patientId,
          unitId: doctor.unitId,
          startsAt,
          endsAt,
          status: 'confirmed',
          doctorId: doctor.id,
          specialtyId: specialty?.id ?? doctor.specialtyId,
          visitType: visit.visitType,
        },
        events: historyEvents(['pending', 'confirmed'], {
          patientId,
          actor: { actorType: 'doctor', actorUserId: doctor.id },
          startsAt,
          endsAt,
          now,
        }),
        results: [],
      });
      if (id) return { id, startsAt };
    }
    return undefined;
  }

  private async visit({ doctor, examTypeIds }: ClinicalDemoScope, visit: DemoVisit, toSign: string[]): Promise<void> {
    const patientId = await this.deps.repository.userIdByEmail(visit.patient);
    if (!patientId) return;
    const booked = await this.book(doctor, visit, patientId, this.deps.clock.now());
    if (!booked) {
      this.warnings.push(`Demo visit of ${visit.patient} skipped: the doctor is already booked at that time`);
      return;
    }
    const { id, startsAt } = booked;
    const actor = { actorId: doctor.id, ip: null };
    const seen = { startsAt: startsAt.toISOString() };
    if (visit.step === 'arrived' || visit.step === 'started') await this.deps.appointments.step(id, actor, 'arrived', seen);
    if (visit.step === 'started') await this.deps.appointments.step(id, actor, 'started', seen);
    if (visit.step === 'completed') {
      const examRequests = (visit.examRequests ?? []).flatMap((code) => {
        const examTypeId = examTypeIds.get(code);
        return examTypeId ? [{ examTypeId }] : [];
      });
      const record = {
        ...(visit.note && { note: visit.note }),
        ...(examRequests.length > 0 && { examRequests }),
        ...(visit.followUpDays && { followUp: { inDays: visit.followUpDays } }),
      };
      const input = completeAppointmentSchema.parse({
        ...seen,
        ...(visit.metrics && { metrics: visit.metrics }),
        ...(Object.keys(record).length > 0 && { record }),
      });
      await this.deps.appointments.record(id, actor, 'completed', input);
    }
    await this.issue(id, startsAt, actor, visit.documents ?? [], toSign);
  }

  private async exampleDocuments(patientId: string, actor: Actor, toSign: string[]): Promise<void> {
    const now = this.deps.clock.now();
    for (const { dayOffset, documents } of EXAMPLE_PATIENT_DOCUMENTS) {
      const seed = SAMPLE_BOOKINGS.find((booking) => booking.kind === 'appointment' && booking.dayOffset === dayOffset);
      if (!seed) continue;
      const startsAt = sampleStart(now, seed);
      const id = await this.deps.repository.appointmentAt(patientId, actor.actorId, startsAt);
      if (id) await this.issue(id, startsAt, actor, documents, toSign);
    }
  }

  private async issue(
    bookingId: string,
    startsAt: Date,
    actor: Actor,
    documents: readonly DemoDocument[],
    toSign: string[],
  ): Promise<void> {
    for (const { kind, content, sign } of documents) {
      const dated = kind === 'certificate' ? { startDate: civilDateIn(CLINIC_TIME_ZONE, startsAt), ...content } : content;
      await this.attempt(`Demo ${kind}`, async () => {
        const issued = await this.deps.documents.issue(
          bookingId,
          actor,
          issueDocumentSchema.parse({ kind, content: dated }),
          'pt',
        );
        if (sign) toSign.push(issued.id);
      });
    }
  }

  private daysAgo(days: number | undefined): string | undefined {
    return days === undefined ? undefined : civilDateIn(CLINIC_TIME_ZONE, new Date(this.deps.clock.now().getTime() - days * DAY));
  }

  private async chart(doctor: Actor, chart: DemoChart): Promise<void> {
    const patientId = await this.deps.repository.userIdByEmail(chart.patient);
    if (!patientId) return;
    const lists = this.deps.clinicalLists;
    const writer = (source: Writer['source']): Writer => ({
      actor: source === 'doctor' ? doctor : { actorId: patientId, ip: null },
      patientId,
      source,
    });
    if (chart.noKnownAllergies) await lists.setAllergyStatus(writer(chart.noKnownAllergies), { status: 'no_known_allergies' });
    for (const { source, ...allergy } of chart.allergies ?? []) {
      await lists.addAllergy(writer(source), allergyInput.parse(allergy));
    }
    const icdIds = await this.deps.repository.icdCodeIds((chart.problems ?? []).map(({ icd }) => icd));
    for (const problem of chart.problems ?? []) {
      const icdCodeId = icdIds.get(problem.icd);
      if (!icdCodeId) {
        this.warnings.push(`Demo problem ${problem.icd} of ${chart.patient} skipped: the ICD-10 code is not loaded`);
        continue;
      }
      const onsetOn = this.daysAgo(problem.onsetDaysAgo);
      const added = await lists.addProblem(
        writer('doctor'),
        problemInput.parse({ icdCodeId, verification: problem.verification, ...(onsetOn && { onsetOn }) }),
      );
      const resolvedOn = this.daysAgo(problem.resolvedDaysAgo);
      if (resolvedOn) await lists.updateProblem(writer('doctor'), added.id, { clinicalStatus: 'resolved', resolvedOn });
    }
    for (const { source, startedDaysAgo, stoppedDaysAgo, ...medication } of chart.medications ?? []) {
      const startedOn = this.daysAgo(startedDaysAgo);
      const added = await lists.addMedication(
        writer(source),
        medicationInput.parse({ ...medication, ...(startedOn && { startedOn }) }),
      );
      const stoppedOn = this.daysAgo(stoppedDaysAgo);
      if (stoppedOn) await lists.updateMedication(writer(source), added.id, { status: 'stopped', stoppedOn });
    }
  }

  private async sign(documentIds: readonly string[], resolveSigner: ClinicalDemoScope['signer']): Promise<void> {
    if (documentIds.length === 0) return;
    const signer = await resolveSigner?.();
    if (!signer) return;
    const wanted = new Set(documentIds);
    let after: string | undefined;
    for (;;) {
      const requests = await this.deps.signing.requests({ limit: MAX_SIGNATURE_REQUESTS, ...(after && { after }) });
      for (const request of requests.filter(({ documentId }) => wanted.has(documentId))) {
        await this.attempt(`Demo signature of ${request.documentId}`, () =>
          this.deps.signing.submit(signer.authority.sign(request, this.deps.clock.now()), {
            clientId: signer.clientId,
            ip: null,
          }),
        );
      }
      after = requests.at(-1)?.documentId;
      if (requests.length < MAX_SIGNATURE_REQUESTS || !after) break;
    }
  }
}
