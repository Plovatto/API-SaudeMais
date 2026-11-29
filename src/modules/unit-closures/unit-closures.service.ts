import { runAfterCommit, type AfterCommit } from '../../database/pg-client.js';
import { notFound, unprocessableField } from '../../lib/app-error.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { refuseExampleEscalation } from '../../lib/example-account.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { Page } from '../../lib/pagination.js';
import { retryOnDeadlock } from '../../lib/pg-errors.js';
import { translate } from '../../lib/messages.js';
import { civilDate, civilDateIn, CLINIC_TIME_ZONE, DAY } from '../../lib/time.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { detectSourceLocale, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { scheduleMessages } from '../doctor-schedule/doctor-schedule.messages.js';
import { nationalHolidays } from './unit-closures.holidays.js';
import { closureMessages, closureNotFound, holidayNames, MAX_CLOSURE_LEAD_DAYS } from './unit-closures.messages.js';
import type {
  AffectedBooking,
  ClosuresQuery,
  CreateClosureInput,
  DoctorClosure,
  Holiday,
  ImpactRequest,
  ImportHolidaysInput,
  UnitClosure,
} from './unit-closures.model.js';
import {
  bookingScope,
  type NewClosure,
  type StoredClosure,
  type UnitClosuresRepository,
} from './unit-closures.repository.js';

interface CreatedClosures {
  items: UnitClosure[];
  cancelledBookings: number;
}

const todayAt = (now: Date) => civilDateIn(CLINIC_TIME_ZONE, now);

const yearOf = (day: string) => Number(day.slice(0, 4));

function ensureYear(year: number, today: string): void {
  const current = yearOf(today);
  if (year < current || year > current + 1) throw unprocessableField(closureMessages.yearOutOfRange);
}

const samePeriod = (closure: Pick<NewClosure, 'startsOn' | 'endsOn'>) => (row: StoredClosure) =>
  row.startsOn === closure.startsOn && row.endsOn === closure.endsOn;

function ensureSchedulable(startsOn: string, today: string): void {
  if (startsOn < today) throw unprocessableField(closureMessages.pastStart);
  if (startsOn > civilDate(Date.parse(today) + MAX_CLOSURE_LEAD_DAYS * DAY)) {
    throw unprocessableField(closureMessages.tooFar);
  }
}

export class UnitClosuresService {
  constructor(
    private readonly repository: UnitClosuresRepository,
    private readonly bookings: BookingsService,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  async page(query: ClosuresQuery): Promise<Page<UnitClosure>> {
    const today = todayAt(this.clock.now());
    const page = await this.repository.page(query, today, currentLocale());
    return { ...page, items: await this.describe(page.items, today) };
  }

  impact({ unitIds, startsOn, endsOn, page, pageSize }: ImpactRequest): Promise<Page<AffectedBooking>> {
    const now = this.clock.now();
    ensureSchedulable(startsOn, todayAt(now));
    return this.repository.impact(
      { unitIds, periods: [{ from: startsOn, to: endsOn }] },
      { page, pageSize },
      now,
      currentLocale(),
    );
  }

  async create(actor: Actor, { unitIds, startsOn, endsOn, kind, reason, cancelAffected }: CreateClosureInput) {
    refuseExampleEscalation(actor.actorId);
    ensureSchedulable(startsOn, todayAt(this.clock.now()));
    const sourceLocale = (await detectSourceLocale(reason)) ?? currentLocale();
    return this.close(actor, unitIds, [{ startsOn, endsOn, kind, reason, sourceLocale }], cancelAffected);
  }

  async holidays(year: number): Promise<{ year: number; items: Holiday[] }> {
    const now = this.clock.now();
    const today = todayAt(now);
    ensureYear(year, today);
    const { registered, affected } = await this.repository.holidayFacts(
      { from: `${year}-01-01`, to: `${year}-12-31` },
      now,
    );
    return {
      year,
      items: nationalHolidays(year).map(({ date, key, optional }) => ({
        date,
        key,
        name: translate(holidayNames[key]),
        optional,
        registered: registered.includes(date),
        past: date < today,
        affectedBookings: affected.get(date) ?? 0,
      })),
    };
  }

  importHolidays(actor: Actor, { dates, cancelAffected }: ImportHolidaysInput): Promise<CreatedClosures> {
    refuseExampleEscalation(actor.actorId);
    const today = todayAt(this.clock.now());
    const locale = currentLocale();
    const closures = dates.map((date): NewClosure => {
      ensureYear(yearOf(date), today);
      const holiday = nationalHolidays(yearOf(date)).find((entry) => entry.date === date);
      if (!holiday || date < today) throw unprocessableField(closureMessages.notAHoliday);
      ensureSchedulable(date, today);
      const reason = translate(holidayNames[holiday.key], locale);
      return { startsOn: date, endsOn: date, kind: 'holiday', reason, sourceLocale: locale };
    });
    return this.close(actor, null, closures, cancelAffected);
  }

  async remove(actor: Actor, id: string): Promise<void> {
    refuseExampleEscalation(actor.actorId);
    const result = await this.repository.remove(id, todayAt(this.clock.now()), actor);
    if (result === 'missing') throw notFound(closureNotFound);
    if (result === 'started') throw unprocessableField(closureMessages.started);
  }

  async ofDoctor(doctorId: string): Promise<{ items: DoctorClosure[] }> {
    const rows = await this.repository.ofDoctor(doctorId, todayAt(this.clock.now()));
    if (!rows) throw notFound(scheduleMessages.profileMissing);
    const reasons = await this.reasonsOf(rows);
    return {
      items: rows.map(({ id: _id, sourceLocale: _sourceLocale, ...row }, index) => ({
        ...row,
        reason: reasons[index] ?? row.reason,
      })),
    };
  }

  private async close(
    actor: Actor,
    unitIds: string[] | null,
    closures: NewClosure[],
    cancelAffected: boolean,
  ): Promise<CreatedClosures> {
    const locale = currentLocale();
    const { stored, cancelled, afterCommits } = await retryOnDeadlock(() =>
      this.repository.transaction(async (tx) => {
        if (!(await this.repository.lockUnits(tx, unitIds))) throw unprocessableField(closureMessages.unknownUnit);
        const { created, all } = await this.repository.insert(tx, unitIds, closures, actor.actorId);
        const rows = await this.repository.byIds(tx, all, locale);
        await this.repository.auditCreated(
          tx,
          actor,
          rows.filter((row) => created.includes(row.id)),
        );
        const pending: AfterCommit[] = [];
        let total = 0;
        for (const closure of cancelAffected ? closures : []) {
          const stored = rows.find(samePeriod(closure));
          if (!stored) continue;
          const result = await this.bookings.cancelInScope(
            tx,
            bookingScope({ unitIds, periods: [{ from: stored.startsOn, to: stored.endsOn }] }),
            {
              role: 'admin',
              userId: actor.actorId,
              reason: { text: stored.reason, locale: stored.sourceLocale ?? closure.sourceLocale },
            },
          );
          if (result.cancelled > 0) await this.repository.auditCancelled(tx, actor, stored, unitIds, result.cancelled);
          total += result.cancelled;
          pending.push(result.afterCommit);
        }
        return { stored: rows, cancelled: total, afterCommits: pending };
      }),
    );
    afterCommits.forEach(runAfterCommit);
    return { items: await this.describe(stored, todayAt(this.clock.now())), cancelledBookings: cancelled };
  }

  private async describe(rows: StoredClosure[], today: string): Promise<UnitClosure[]> {
    const reasons = await this.reasonsOf(rows);
    return rows.map(({ sourceLocale: _sourceLocale, createdAt, ...row }, index) => ({
      ...row,
      reason: reasons[index] ?? row.reason,
      createdAt: createdAt.toISOString(),
      deletable: row.startsOn > today,
    }));
  }

  private reasonsOf(rows: readonly Pick<StoredClosure, 'id' | 'reason' | 'sourceLocale'>[]) {
    return this.freeText.translate(
      rows.map(({ id, reason, sourceLocale }) => ({
        entity: 'unit_closure' as const,
        id,
        field: 'reason',
        text: reason,
        sourceLocale,
      })),
    );
  }
}
