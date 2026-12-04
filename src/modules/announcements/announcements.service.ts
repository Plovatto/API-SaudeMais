import type { Transaction } from '../../database/pg-client.js';
import type { Role } from '../../database/schema/users.js';
import { invalidData, notFound, type FieldErrors } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { definedFields } from '../../lib/defined.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { Prefill } from '../content-translations/content-translations.prefill.js';
import { saveTranslations } from '../content-translations/content-translations.repository.js';
import { hasTexts, sourceTexts, splitTexts, textsByLocale } from '../content-translations/content-translations.texts.js';
import {
  announcementNotFound,
  endInThePast,
  endNotAfterStart,
  targetsNeedPeople,
  unknownSpecialties,
  unknownUnits,
} from './announcements.messages.js';
import {
  reportedCount,
  type AnnouncementAudience,
  type AnnouncementsQuery,
  type CreateAnnouncementInput,
  type UpdateAnnouncementInput,
} from './announcements.model.js';
import type { AnnouncementChanges, AnnouncementsRepository, AudienceTargets } from './announcements.repository.js';

const entity = 'announcement' as const;

const dateOrNull = (value: string | null | undefined) => (value ? new Date(value) : null);

const onlyAdmins = (roles: readonly Role[]) => roles.every((role) => role === 'admin');

const hasTargets = ({ unitIds, specialtyIds }: AudienceTargets) => unitIds.length > 0 || specialtyIds.length > 0;

export class AnnouncementsService {
  constructor(
    private readonly repository: AnnouncementsRepository,
    private readonly freeText: FreeTextTranslator,
    private readonly prefill: Prefill,
    private readonly clock: Clock,
  ) {}

  page(query: AnnouncementsQuery) {
    return this.repository.page(query, this.clock.now(), currentLocale());
  }

  async reach(audience: AnnouncementAudience) {
    return { users: reportedCount(await this.repository.reach(audience, this.clock.now()), audience) };
  }

  async visible(userId: string, role: Role) {
    const now = this.clock.now();
    const rows = await this.repository.visible(userId, role, now);
    await this.repository.recordViews(
      userId,
      rows.map(({ id }) => id),
      now,
    );
    const texts = await this.freeText.translate(
      rows.flatMap(({ id, title, body, sourceLocale }) => [
        { entity, id, field: 'title', text: title, sourceLocale },
        { entity, id, field: 'body', text: body, sourceLocale },
      ]),
    );
    return {
      items: rows.map(({ sourceLocale: _sourceLocale, ...row }, index) => ({
        ...row,
        title: texts[2 * index] ?? row.title,
        body: texts[2 * index + 1] ?? row.body,
      })),
    };
  }

  async dismiss(userId: string, roles: readonly Role[], id: string): Promise<void> {
    if (!(await this.repository.dismiss(userId, roles, id, this.clock.now()))) throw notFound(announcementNotFound);
  }

  create(actor: Actor, input: CreateAnnouncementInput) {
    const now = this.clock.now();
    const locale = currentLocale();
    const startsAt = input.startsAt ? new Date(input.startsAt) : now;
    const endsAt = dateOrNull(input.endsAt);
    if (endsAt && endsAt <= startsAt) throw invalidData({ endsAt: endNotAfterStart });
    if (endsAt && endsAt <= now) throw invalidData({ endsAt: endInThePast });
    const targets = { unitIds: input.audienceUnitIds, specialtyIds: input.audienceSpecialtyIds };
    const saved = this.repository.transaction(async (tx) => {
      await this.ensureAudience(tx, input.audienceRoles, targets, targets);
      const id = await this.repository.insert(tx, {
        title: input.title,
        body: input.body,
        severity: input.severity,
        audienceRoles: input.audienceRoles,
        startsAt,
        endsAt,
        createdBy: actor.actorId,
        updatedBy: actor.actorId,
        sourceLocale: locale,
      });
      await this.repository.replaceTargets(tx, id, targets);
      const created = await this.repository.find(tx, id, now);
      await saveTranslations(tx, {
        entity,
        id,
        sourceLocale: locale,
        source: sourceTexts(entity, created),
        texts: input.translations ?? {},
      });
      await recordAudit(tx, {
        ...actor,
        action: 'announcement.created',
        entityType: entity,
        entityId: id,
        metadata: {
          title: created.title,
          severity: created.severity,
          audienceRoles: created.audienceRoles.join(','),
          audienceUnitIds: created.audienceUnitIds.join(','),
          audienceSpecialtyIds: created.audienceSpecialtyIds.join(','),
          startsAt: created.startsAt,
          endsAt: created.endsAt,
        },
      });
      return this.repository.describe(tx, created, locale);
    });
    return this.prefill.after(entity, saved);
  }

  update(actor: Actor, id: string, input: UpdateAnnouncementInput) {
    const now = this.clock.now();
    const locale = currentLocale();
    const { startsAt, endsAt, title, body, translations, audienceUnitIds, audienceSpecialtyIds, ...rest } = input;
    const sentTargets = definedFields({ unitIds: audienceUnitIds, specialtyIds: audienceSpecialtyIds });
    const saved = this.repository.transaction(async (tx) => {
      const current = await this.repository.lock(tx, id);
      if (!current) throw notFound(announcementNotFound);
      const { source, others } = splitTexts(entity, current.sourceLocale, textsByLocale(locale, { title, body }, translations));
      const changes = definedFields({
        ...rest,
        ...(source.title && { title: source.title }),
        ...(source.body && { body: source.body }),
        ...(startsAt && { startsAt: new Date(startsAt) }),
        ...(endsAt !== undefined && { endsAt: dateOrNull(endsAt) }),
      });
      const nextStart = changes.startsAt ?? current.startsAt;
      const nextEnd = changes.endsAt === undefined ? current.endsAt : changes.endsAt;
      if (nextEnd && nextEnd <= nextStart) {
        throw invalidData({ [endsAt !== undefined ? 'endsAt' : 'startsAt']: endNotAfterStart });
      }
      if (changes.endsAt && changes.endsAt <= now) throw invalidData({ endsAt: endInThePast });
      const storedTargets = await this.repository.targetsOf(tx, id);
      const added = (sent: readonly string[] | undefined, stored: readonly string[]) =>
        (sent ?? []).filter((targetId) => !stored.includes(targetId));
      await this.ensureAudience(
        tx,
        changes.audienceRoles ?? current.audienceRoles,
        { ...storedTargets, ...sentTargets },
        {
          unitIds: added(sentTargets.unitIds, storedTargets.unitIds),
          specialtyIds: added(sentTargets.specialtyIds, storedTargets.specialtyIds),
        },
      );
      await this.repository.update(tx, id, { ...changes, updatedBy: actor.actorId } satisfies AnnouncementChanges);
      await this.repository.replaceTargets(tx, id, sentTargets);
      const updated = await this.repository.find(tx, id, now);
      await saveTranslations(tx, {
        entity,
        id,
        sourceLocale: current.sourceLocale,
        previous: sourceTexts(entity, current),
        source: sourceTexts(entity, updated),
        texts: others,
      });
      const fields = [
        ...Object.keys(changes),
        ...Object.keys(definedFields({ audienceUnitIds, audienceSpecialtyIds })),
        ...(hasTexts(others) ? ['translations'] : []),
      ];
      await recordAudit(tx, {
        ...actor,
        action: 'announcement.updated',
        entityType: entity,
        entityId: id,
        metadata: { fields },
      });
      return this.repository.describe(tx, updated, locale);
    });
    return this.prefill.after(entity, saved);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    await this.repository.transaction(async (tx) => {
      const current = await this.repository.lock(tx, id);
      if (!current) throw notFound(announcementNotFound);
      await this.repository.remove(tx, id);
      await recordAudit(tx, {
        ...actor,
        action: 'announcement.deleted',
        entityType: entity,
        entityId: id,
        metadata: { title: current.title },
      });
    });
  }

  private async ensureAudience(
    tx: Transaction,
    roles: readonly Role[],
    targets: AudienceTargets,
    sent: AudienceTargets,
  ): Promise<void> {
    if (onlyAdmins(roles) && hasTargets(targets)) throw invalidData({ audienceRoles: targetsNeedPeople });
    const missing = await this.repository.missingTargets(tx, sent);
    const errors: FieldErrors = {
      ...(missing.units && { audienceUnitIds: unknownUnits }),
      ...(missing.specialties && { audienceSpecialtyIds: unknownSpecialties }),
    };
    if (Object.keys(errors).length > 0) throw invalidData(errors);
  }
}
