import type { Role } from '../../database/schema/users.js';
import { invalidData, notFound } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { definedFields } from '../../lib/defined.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { Prefill } from '../content-translations/content-translations.prefill.js';
import { saveTranslations } from '../content-translations/content-translations.repository.js';
import { hasTexts, sourceTexts, splitTexts, textsByLocale } from '../content-translations/content-translations.texts.js';
import { announcementNotFound, endNotAfterStart } from './announcements.messages.js';
import type {
  AnnouncementsQuery,
  CreateAnnouncementInput,
  UpdateAnnouncementInput,
} from './announcements.model.js';
import type { AnnouncementChanges, AnnouncementsRepository } from './announcements.repository.js';

const entity = 'announcement' as const;

const dateOrNull = (value: string | null | undefined) => (value ? new Date(value) : null);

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

  async visible(role: Role) {
    const rows = await this.repository.visible(role, this.clock.now());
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

  create(actor: Actor, input: CreateAnnouncementInput) {
    const now = this.clock.now();
    const locale = currentLocale();
    const startsAt = input.startsAt ? new Date(input.startsAt) : now;
    const endsAt = dateOrNull(input.endsAt);
    if (endsAt && endsAt <= startsAt) throw invalidData({ endsAt: endNotAfterStart });
    const saved = this.repository.transaction(async (tx) => {
      const created = await this.repository.insert(
        tx,
        {
          title: input.title,
          body: input.body,
          severity: input.severity,
          audienceRoles: input.audienceRoles,
          startsAt,
          endsAt,
          createdBy: actor.actorId,
          updatedBy: actor.actorId,
          sourceLocale: locale,
        },
        now,
      );
      await saveTranslations(tx, {
        entity,
        id: created.id,
        sourceLocale: locale,
        source: sourceTexts(entity, created),
        texts: input.translations ?? {},
      });
      await recordAudit(tx, {
        ...actor,
        action: 'announcement.created',
        entityType: entity,
        entityId: created.id,
        metadata: {
          title: created.title,
          severity: created.severity,
          audienceRoles: created.audienceRoles.join(','),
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
    const { startsAt, endsAt, title, body, translations, ...rest } = input;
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
      const updated = await this.repository.update(
        tx,
        id,
        { ...changes, updatedBy: actor.actorId } satisfies AnnouncementChanges,
        now,
      );
      await saveTranslations(tx, {
        entity,
        id,
        sourceLocale: current.sourceLocale,
        previous: sourceTexts(entity, current),
        source: sourceTexts(entity, updated),
        texts: others,
      });
      const fields = [...Object.keys(changes), ...(hasTexts(others) ? ['translations'] : [])];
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
}
