import type { Transaction } from '../../database/pg-client.js';
import { conflictError, notFound, unprocessableField } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilPeriodIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import { slotAt, slotDays } from '../../lib/time-slots.js';
import { patientConflict } from '../bookings/bookings.messages.js';
import { exceptOwn } from '../bookings/bookings.repository.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { detectSourceLocale, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { ensureOpen } from '../unit-closures/unit-closures.availability.js';
import {
  examBookingNotFound,
  examConflicts,
  examOfferNotFound,
  outsideExamAvailability,
} from './exam-bookings.messages.js';
import type {
  BookExamInput,
  CancelExamInput,
  ExamAvailability,
  ExamAvailabilityQuery,
  ExamBooking,
} from './exam-bookings.model.js';
import type { RescheduleInput } from '../appointments/appointments.model.js';
import type { VisitRecordsService } from '../visit-records/visit-records.service.js';
import {
  freeLanes,
  lanesInUse,
  type ExamBookingsRepository,
  type ExamSlotContext,
  type Offer,
} from './exam-bookings.repository.js';
import { translateRatedBookings } from '../visit-ratings/visit-ratings.texts.js';

const exclusionConflicts = {
  bookings_exam_lane_no_overlap_excl: examConflicts.noCapacity,
  bookings_patient_no_overlap_excl: patientConflict,
};


export class ExamBookingsService {
  constructor(
    private readonly repository: ExamBookingsRepository,
    private readonly bookings: BookingsService,
    private readonly freeText: FreeTextTranslator,
    private readonly visitRecords: VisitRecordsService,
    private readonly clock: Clock,
  ) {}

  async availability(
    { unitId, examTypeId, rescheduling, ...period }: ExamAvailabilityQuery,
    patientId: string,
  ): Promise<ExamAvailability> {
    const now = this.clock.now();
    const { start: from, end: to } = civilPeriodIn(CLINIC_TIME_ZONE, period);
    const context = await this.repository.availabilityContext(
      { unitId, examTypeId },
      { from, to, now },
      exceptOwn(patientId, rescheduling),
    );
    if (!context) throw notFound(examOfferNotFound);
    const days = slotDays({ ...context, ...period, now, timeZone: CLINIC_TIME_ZONE, busy: [] }).map(
      ({ date, slots }) => ({
        date,
        slots: slots
          .map((slot) => ({
            ...slot,
            remaining: freeLanes(context.capacity, context.lanes, new Date(slot.startsAt), new Date(slot.endsAt))
              .length,
          }))
          .filter((slot) => slot.remaining > 0),
      }),
    );
    return { days: days.filter((day) => day.slots.length > 0) };
  }

  async book(patientId: string, input: BookExamInput): Promise<ExamBooking> {
    const notesSourceLocale = await detectSourceLocale(input.notes);
    const id = await this.bookings.writeAsPatient(patientId, exclusionConflicts, (tx) =>
      this.create(tx, patientId, input, notesSourceLocale),
    );
    return this.detail(id, patientId);
  }

  async detail(id: string, patientId: string): Promise<ExamBooking> {
    const exam = await this.repository.find(id, patientId, this.clock.now(), currentLocale());
    if (!exam) throw notFound(examBookingNotFound);
    const [translated] = await translateRatedBookings(this.freeText, [exam]);
    if (!translated) throw notFound(examBookingNotFound);
    return translated;
  }

  async cancel(id: string, patientId: string, { startsAt }: CancelExamInput): Promise<ExamBooking> {
    if (!(await this.repository.offerOf(id, patientId))) throw notFound(examBookingNotFound);
    const canceller = { role: 'patient' as const, userId: patientId, reason: null };
    await this.bookings.commitSeen(
      (tx) => this.bookings.cancelSeen(tx, { id, startsAt: new Date(startsAt) }, canceller),
      examConflicts.invalidState,
    );
    return this.detail(id, patientId);
  }

  async reschedule(id: string, patientId: string, { startsAt, newStartsAt }: RescheduleInput): Promise<ExamBooking> {
    const offer = await this.repository.offerOf(id, patientId);
    if (!offer) throw notFound(examBookingNotFound);
    const target = new Date(newStartsAt);
    await this.bookings.rescheduleAsPatient(patientId, exclusionConflicts, async (tx) => {
      const now = this.clock.now();
      const context = await this.repository.lockOffer(tx, offer, now);
      if (!context) throw conflictError(examConflicts.notReschedulable);
      return this.bookings.moveSeen(
        tx,
        { id, patientId, startsAt: new Date(startsAt), newStartsAt: target, now },
        examConflicts.notReschedulable,
        ({ lane }) => this.seat(tx, context, offer, { startsAt: target, now }, { id, patientId, lane }),
      );
    });
    return this.detail(id, patientId);
  }

  private async create(
    tx: Transaction,
    patientId: string,
    { unitId, examTypeId, notes, examRequestId, ...input }: BookExamInput,
    notesSourceLocale: Locale | null,
  ) {
    const now = this.clock.now();
    await this.bookings.ensureActiveLimit(tx, patientId, 'exam', now);
    const offer = { unitId, examTypeId };
    const context = await this.repository.lockOffer(tx, offer, now);
    if (!context) throw notFound(examOfferNotFound);
    const startsAt = new Date(input.startsAt);
    const seat = await this.seat(tx, context, offer, { startsAt, now });
    const id = await this.repository.create(tx, {
      ...offer,
      ...seat,
      patientId,
      startsAt,
      notes: notes || null,
      notesSourceLocale: notes ? notesSourceLocale : null,
      now,
    });
    if (examRequestId) await this.visitRecords.fulfilExam(tx, examRequestId, examTypeId, { bookingId: id, patientId, now });
    return id;
  }

  private async seat(
    tx: Transaction,
    context: ExamSlotContext,
    offer: Offer,
    { startsAt, now }: { startsAt: Date; now: Date },
    current?: { id: string; patientId: string; lane: number | null },
  ) {
    ensureOpen(context.closedDates, startsAt);
    const slot = slotAt({ ...context, now, timeZone: CLINIC_TIME_ZONE }, startsAt);
    if (!slot) throw unprocessableField(outsideExamAvailability);
    const endsAt = new Date(slot.endsAt);
    const except = current && exceptOwn(current.patientId, current.id);
    const lanes = await lanesInUse(tx, offer, { from: startsAt, to: endsAt }, except);
    const free = freeLanes(context.capacity, lanes, startsAt, endsAt);
    const lane = current?.lane && free.includes(current.lane) ? current.lane : free[0];
    if (lane === undefined) throw conflictError(examConflicts.noCapacity);
    return { endsAt, lane };
  }
}
