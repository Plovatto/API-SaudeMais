import { runAfterCommit, type AfterCommit, type Transaction } from '../../database/pg-client.js';
import { conflictError, notFound, unprocessableField, type FieldConflict } from '../../lib/app-error.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import { CLINIC_TIME_ZONE } from '../../lib/time.js';
import { slotAt } from '../../lib/time-slots.js';
import { forbidden } from '../../middleware/auth.js';
import { patientConflict } from '../bookings/bookings.messages.js';
import {
  hasCompletedVisit,
  type BookingSide,
  type Outcome,
  type SeenBooking,
  type VisitStep,
} from '../bookings/bookings.repository.js';
import type { BookingsService } from '../bookings/bookings.service.js';
import { cancelReasonOf } from '../bookings/bookings.texts.js';
import { detectSourceLocale, type FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { SlotContext } from '../doctors/doctors.repository.js';
import { doctorNotFound } from '../doctors/doctors.messages.js';
import { ensureOpen } from '../unit-closures/unit-closures.availability.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { visitRecordRules } from '../visit-records/visit-records.messages.js';
import type { VisitRecordsService } from '../visit-records/visit-records.service.js';
import { appointmentConflicts, appointmentNotFound, appointmentRules } from './appointments.messages.js';
import type {
  Appointment,
  BookAppointmentInput,
  CancelAppointmentInput,
  CompleteAppointmentInput,
  RescheduleInput,
  SeenAppointmentInput,
} from './appointments.model.js';
import { insertMetrics, type AppointmentsRepository, type Viewer } from './appointments.repository.js';
import { translateRatedBookings } from '../visit-ratings/visit-ratings.texts.js';

const exclusionConflicts = {
  bookings_doctor_no_overlap_excl: appointmentConflicts.slotTaken,
  bookings_patient_no_overlap_excl: patientConflict,
};


function ensureParty({ roles }: Viewer): void {
  if (!roles.includes('patient') && !roles.includes('doctor')) throw forbidden();
}

const patientViewer = (userId: string): Viewer => ({ userId, roles: ['patient'] });

function slotEnd(context: SlotContext, startsAt: Date, now: Date): Date {
  ensureOpen(context.closedDates, startsAt);
  const slot = slotAt({ ...context, now, timeZone: CLINIC_TIME_ZONE }, startsAt);
  if (!slot) throw unprocessableField(appointmentRules.outsideAvailability);
  return new Date(slot.endsAt);
}

export class AppointmentsService {
  constructor(
    private readonly repository: AppointmentsRepository,
    private readonly notifications: NotificationsService,
    private readonly bookings: BookingsService,
    private readonly freeText: FreeTextTranslator,
    private readonly visitRecords: VisitRecordsService,
    private readonly clock: Clock,
  ) {}

  async book(patientId: string, input: BookAppointmentInput): Promise<Appointment> {
    if (input.doctorId === patientId) throw unprocessableField(appointmentRules.selfBooking);
    if (input.followUpId && input.visitType !== 'follow_up') throw unprocessableField(visitRecordRules.followUpVisitType);
    const notesSourceLocale = await detectSourceLocale(input.notes);
    const { id, afterCommit } = await this.bookings.bookAsPatient(patientId, exclusionConflicts, (tx) =>
      this.create(tx, patientId, input, notesSourceLocale),
    );
    runAfterCommit(afterCommit);
    return this.detail(id, patientViewer(patientId));
  }

  async detail(id: string, viewer: Viewer): Promise<Appointment> {
    ensureParty(viewer);
    return this.find(id, viewer);
  }

  async cancel(id: string, viewer: Viewer, { startsAt, reason }: CancelAppointmentInput): Promise<Appointment> {
    ensureParty(viewer);
    const cancelReason = await cancelReasonOf(reason);
    return this.change(id, viewer, appointmentConflicts.invalidState, (role) => {
      if (role === 'doctor' && !reason) throw unprocessableField(appointmentRules.reasonRequired);
      const canceller = { role, userId: viewer.userId, reason: cancelReason };
      return (tx) => this.bookings.cancelSeen(tx, { id, startsAt: new Date(startsAt) }, canceller);
    });
  }

  confirm(id: string, doctorId: string, input: SeenAppointmentInput): Promise<Appointment> {
    return this.changeAsDoctor(id, doctorId, input, appointmentConflicts.notConfirmable, (tx, seen) =>
      this.bookings.confirmSeen(tx, seen, doctorId),
    );
  }

  async record(
    id: string,
    actor: Actor,
    outcome: Outcome,
    { metrics, record, ...input }: CompleteAppointmentInput,
  ): Promise<Appointment> {
    const doctorId = actor.actorId;
    const locales = await this.visitRecords.detectLocales(record);
    return this.changeAsDoctor(id, doctorId, input, appointmentConflicts.notRecordable, async (tx, seen) => {
      const now = this.clock.now();
      const afterCommit = await this.bookings.recordSeen(tx, seen, doctorId, outcome, now);
      if (!afterCommit) return afterCommit;
      if (metrics) await insertMetrics(tx, id, metrics, now);
      if (!record || !locales) return afterCommit;
      const notified = await this.visitRecords.saveAtCompletion(tx, id, actor, record, locales, now);
      return () => {
        afterCommit();
        notified();
      };
    });
  }

  step(id: string, actor: Actor, step: VisitStep, input: SeenAppointmentInput): Promise<Appointment> {
    const doctorId = actor.actorId;
    return this.changeAsDoctor(id, doctorId, input, appointmentConflicts.visitChanged, async (tx, seen) => {
      const afterCommit = await this.bookings.stepSeen(tx, seen, doctorId, step, this.clock.now());
      if (afterCommit) {
        await recordAudit(tx, { ...actor, action: `appointment.${step}`, entityType: 'appointment', entityId: id });
      }
      return afterCommit;
    });
  }

  private changeAsDoctor(
    id: string,
    doctorId: string,
    { startsAt }: SeenAppointmentInput,
    conflict: FieldConflict,
    work: (tx: Transaction, seen: SeenBooking) => Promise<AfterCommit | undefined>,
  ): Promise<Appointment> {
    const seen = { id, startsAt: new Date(startsAt) };
    return this.change(id, { userId: doctorId, roles: ['doctor'] }, conflict, () => (tx) => work(tx, seen));
  }

  async reschedule(id: string, patientId: string, { startsAt, newStartsAt }: RescheduleInput): Promise<Appointment> {
    const viewer = patientViewer(patientId);
    const party = await this.repository.partyOf(id, viewer);
    if (!party) throw notFound(appointmentNotFound);
    const target = new Date(newStartsAt);
    const afterCommit = await this.bookings.rescheduleAsPatient(patientId, exclusionConflicts, async (tx) => {
      const now = this.clock.now();
      const context = await this.repository.lockDoctor(tx, { ...party, now });
      if (!context) throw conflictError(appointmentConflicts.notReschedulable);
      const moved = await this.bookings.moveSeen(
        tx,
        { id, patientId, startsAt: new Date(startsAt), newStartsAt: target, now },
        appointmentConflicts.notReschedulable,
        () => ({ endsAt: slotEnd(context, target, now), status: 'pending' }),
      );
      return this.notifications.notify(tx, [
        {
          userId: party.doctorId,
          audienceRole: 'doctor',
          type: 'appointment_rescheduled',
          bookingId: id,
          params: { startsAt: moved.startsAt.toISOString(), fromStartsAt: moved.fromStartsAt.toISOString() },
        },
      ]);
    });
    runAfterCommit(afterCommit);
    return this.find(id, viewer);
  }

  private async change(
    id: string,
    viewer: Viewer,
    conflict: FieldConflict,
    prepare: (role: BookingSide) => (tx: Transaction) => Promise<AfterCommit | undefined>,
  ): Promise<Appointment> {
    const party = await this.repository.partyOf(id, viewer);
    if (!party) throw notFound(appointmentNotFound);
    await this.bookings.commitSeen(prepare(party.side), conflict);
    return this.find(id, viewer);
  }

  private async find(id: string, viewer: Viewer): Promise<Appointment> {
    const appointment = await this.repository.find(id, viewer, this.clock.now(), currentLocale());
    if (!appointment) throw notFound(appointmentNotFound);
    const [translated] = await translateRatedBookings(this.freeText, [appointment]);
    if (!translated) throw notFound(appointmentNotFound);
    const names = [translated.patient.fullName, translated.doctor.fullName];
    return { ...translated, patientInstructions: await this.visitRecords.patientInstructions(id, names) };
  }

  private async create(
    tx: Transaction,
    patientId: string,
    { doctorId, specialtyId, visitType, notes, followUpId, ...input }: BookAppointmentInput,
    notesSourceLocale: Locale | null,
  ) {
    const now = this.clock.now();
    const context = await this.repository.lockDoctor(tx, { doctorId, specialtyId, now });
    if (!context) throw notFound(doctorNotFound);
    await this.bookings.ensureActiveLimit(tx, patientId, 'appointment', now);
    if (!context.specialtyIds.includes(specialtyId)) throw unprocessableField(appointmentRules.specialtyMismatch);
    if (visitType === 'follow_up' && !followUpId && !(await hasCompletedVisit(tx, patientId, doctorId)))
      throw unprocessableField(appointmentRules.followUpWithoutVisit);
    const startsAt = new Date(input.startsAt);
    const endsAt = slotEnd(context, startsAt, now);
    const id = await this.repository.create(tx, {
      patientId,
      doctorId,
      specialtyId,
      visitType,
      startsAt,
      endsAt,
      notes: notes || null,
      notesSourceLocale: notes ? notesSourceLocale : null,
      now,
    });
    if (followUpId) await this.visitRecords.fulfilFollowUp(tx, followUpId, specialtyId, { bookingId: id, patientId, now });
    const afterCommit = await this.notifications.notify(tx, [
      {
        userId: doctorId,
        audienceRole: 'doctor',
        type: 'appointment_requested',
        bookingId: id,
        params: { startsAt: startsAt.toISOString() },
      },
    ]);
    return { id, afterCommit };
  }
}
