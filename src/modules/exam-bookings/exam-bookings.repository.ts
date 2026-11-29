import { and, eq, gt, lt, sql, type SQL } from 'drizzle-orm';
import { readSnapshot, type Database, type Transaction } from '../../database/pg-client.js';
import { bookings } from '../../database/schema/bookings.js';
import { examTypes, unitExamOffers, units } from '../../database/schema/catalog.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import type { SlotRequest } from '../../lib/time-slots.js';
import {
  actionsAt,
  cancellationColumns,
  eventsOf,
  hasResult,
  placeColumns,
  recordCreated,
  splitActions,
  viewOf,
  visitColumns,
} from '../bookings/bookings.repository.js';
import { catalogName, examPreparation } from '../catalog/catalog.names.js';
import { authorLocales } from '../content-translations/content-translations.authors.js';
import { hoursOf } from '../doctor-schedule/doctor-schedule.repository.js';
import { bookingWindow, slotPolicy } from '../doctors/doctors.repository.js';
import { closedDatesFrom } from '../unit-closures/unit-closures.availability.js';
import { newPublicCode } from './exam-bookings.code.js';
import type { ExamBooking } from './exam-bookings.model.js';
import { visitRatings } from '../../database/schema/visit-ratings.js';
import { ratedColumns, splitRating } from '../visit-ratings/visit-ratings.repository.js';
import type { Rated } from '../visit-ratings/visit-ratings.texts.js';

export interface Offer {
  unitId: string;
  examTypeId: string;
}

interface LaneUse {
  startsAt: Date;
  endsAt: Date;
  lane: number;
}

export type ExamSlotContext = Pick<
  SlotRequest,
  'ranges' | 'unitHours' | 'durationMin' | 'minLeadMinutes' | 'bookingHorizonDays' | 'blockedDates'
> & { capacity: number; closedDates: string[] };

const CODE_ATTEMPTS = 5;

interface Period {
  from: Date;
  to: Date;
}

interface Sized extends Sizing {
  now: Date;
}

interface NewExam extends Offer {
  patientId: string;
  lane: number;
  startsAt: Date;
  endsAt: Date;
  notes: string | null;
  notesSourceLocale: Locale | null;
  now: Date;
}

interface Sizing {
  capacity: number;
  durationMin: number;
}

async function slotFrame(
  db: Pick<Database, 'select'>,
  unitId: string,
  { now, ...sizing }: Sized,
): Promise<ExamSlotContext> {
  const unitHours = await hoursOf(db, unitId);
  const ranges = unitHours.map(({ weekday, openMin, closeMin }) => ({ weekday, startMin: openMin, endMin: closeMin }));
  const policy = await slotPolicy(db);
  const closedDates = await closedDatesFrom(db, unitId, bookingWindow(policy, now));
  return { ...sizing, ranges, unitHours, ...policy, blockedDates: closedDates, closedDates };
}

const examWith = (id: string, patientId: string) =>
  and(eq(bookings.id, id), eq(bookings.kind, 'exam'), eq(bookings.patientId, patientId));

export function lanesInUse(
  db: Pick<Database, 'select'>,
  { unitId, examTypeId }: Offer,
  { from, to }: Period,
  except?: SQL,
): Promise<LaneUse[]> {
  return db
    .select({ startsAt: bookings.startsAt, endsAt: bookings.endsAt, lane: sql<number>`${bookings.lane}` })
    .from(bookings)
    .where(
      and(
        eq(bookings.unitId, unitId),
        eq(bookings.examTypeId, examTypeId),
        eq(bookings.kind, 'exam'),
        eq(bookings.status, 'confirmed'),
        lt(bookings.startsAt, to),
        gt(bookings.endsAt, from),
        except,
      ),
    );
}

export function freeLanes(capacity: number, lanes: LaneUse[], startsAt: Date, endsAt: Date): number[] {
  const taken = new Set(lanes.filter((use) => use.startsAt < endsAt && startsAt < use.endsAt).map((use) => use.lane));
  return Array.from({ length: capacity }, (_, index) => index + 1).filter((lane) => !taken.has(lane));
}

export class ExamBookingsRepository {
  constructor(private readonly db: Database) {}

  availabilityContext(
    offer: Offer,
    period: Period & { now: Date },
    except: SQL | undefined,
  ): Promise<(ExamSlotContext & { lanes: LaneUse[] }) | undefined> {
    return this.db.transaction(async (tx) => {
      const [sizing] = await tx
        .select({ capacity: unitExamOffers.capacityPerSlot, durationMin: examTypes.durationMin })
        .from(unitExamOffers)
        .innerJoin(units, eq(units.id, unitExamOffers.unitId))
        .innerJoin(examTypes, eq(examTypes.id, unitExamOffers.examTypeId))
        .where(
          and(
            eq(unitExamOffers.unitId, offer.unitId),
            eq(unitExamOffers.examTypeId, offer.examTypeId),
            eq(unitExamOffers.isActive, true),
            eq(units.isActive, true),
            eq(examTypes.isActive, true),
          ),
        );
      if (!sizing) return undefined;
      return {
        ...(await slotFrame(tx, offer.unitId, { ...sizing, now: period.now })),
        lanes: await lanesInUse(tx, offer, period, except),
      };
    }, readSnapshot);
  }

  async lockOffer(tx: Transaction, { unitId, examTypeId }: Offer, now: Date): Promise<ExamSlotContext | undefined> {
    const [unit] = await tx.select({ isActive: units.isActive }).from(units).where(eq(units.id, unitId)).for('share');
    const [examType] = await tx
      .select({ isActive: examTypes.isActive, durationMin: examTypes.durationMin })
      .from(examTypes)
      .where(eq(examTypes.id, examTypeId))
      .for('share');
    const [offer] = await tx
      .select({ isActive: unitExamOffers.isActive, capacity: unitExamOffers.capacityPerSlot })
      .from(unitExamOffers)
      .where(and(eq(unitExamOffers.unitId, unitId), eq(unitExamOffers.examTypeId, examTypeId)))
      .for('no key update');
    if (!unit?.isActive || !examType?.isActive || !offer?.isActive) return undefined;
    return slotFrame(tx, unitId, { capacity: offer.capacity, durationMin: examType.durationMin, now });
  }

  async create(tx: Transaction, exam: NewExam, attempt = 1): Promise<string> {
    const { patientId, now, ...fields } = exam;
    const [row] = await tx
      .insert(bookings)
      .values({ ...fields, kind: 'exam', status: 'confirmed', patientId, publicCode: newPublicCode(), createdAt: now })
      .onConflictDoNothing({ target: bookings.publicCode })
      .returning({ id: bookings.id });
    if (!row && attempt >= CODE_ATTEMPTS) throw new Error(`No free public code after ${CODE_ATTEMPTS} attempts`);
    if (!row) return this.create(tx, exam, attempt + 1);
    await recordCreated(tx, { bookingId: row.id, patientId, status: 'confirmed', now });
    return row.id;
  }

  async offerOf(id: string, patientId: string): Promise<Offer | undefined> {
    const [row] = await this.db
      .select({ unitId: bookings.unitId, examTypeId: sql<string>`${bookings.examTypeId}` })
      .from(bookings)
      .where(examWith(id, patientId));
    return row;
  }

  find(id: string, patientId: string, now: Date, locale: Locale): Promise<Rated<ExamBooking> | undefined> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: bookings.id,
          status: sql<ExamBooking['status']>`${bookings.status}`,
          publicCode: sql<string>`${bookings.publicCode}`,
          startsAt: bookings.startsAt,
          endsAt: bookings.endsAt,
          notes: bookings.notes,
          notesLocale: bookings.notesSourceLocale,
          notesAuthor: authorLocales.bookingNotes,
          examType: {
            id: examTypes.id,
            name: catalogName('exam_type', locale),
            kind: examTypes.kind,
            preparationNotes: examPreparation(locale),
          },
          unit: placeColumns(locale).unit,
          hasResult,
          attendanceConfirmedAt: bookings.attendanceConfirmedAt,
          ...visitColumns,
          cancellation: cancellationColumns,
          createdAt: bookings.createdAt,
          rescheduleCount: bookings.rescheduleCount,
          patientName: users.fullName,
          ...ratedColumns,
        })
        .from(bookings)
        .innerJoin(units, eq(units.id, bookings.unitId))
        .innerJoin(examTypes, eq(examTypes.id, bookings.examTypeId))
        .innerJoin(users, eq(users.id, bookings.patientId))
        .leftJoin(visitRatings, eq(visitRatings.bookingId, bookings.id))
        .where(examWith(id, patientId));
      if (!row) return undefined;
      const { patientName, ...exam } = row;
      const { rest, state, comment } = splitRating(exam, now);
      const { view, actions } = splitActions(rest, 'exam', await actionsAt(tx, now));
      const {
        booking: { arrivedAt: _arrivedAt, startedAt: _startedAt, ...booking },
        locales,
      } = viewOf(view);
      return {
        comment,
        booking: {
          ...booking,
          createdAt: row.createdAt.toISOString(),
          actions,
          ...state,
          events: await eventsOf(tx, id),
        },
        locales,
        names: [patientName],
      };
    }, readSnapshot);
  }
}
