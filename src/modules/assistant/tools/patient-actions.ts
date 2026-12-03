import { z } from 'zod';
import { bookingKinds, visitTypes, type VisitType } from '../../../database/schema/bookings.js';
import { translate } from '../../../lib/messages.js';
import {
  bookAppointmentSchema,
  cancelAppointmentSchema,
  seenStartsAt,
} from '../../appointments/appointments.model.js';
import { bookExamSchema } from '../../exam-bookings/exam-bookings.model.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { bookingTitle, doctorById, examOffer, upcomingBooking } from './bookings.js';
import { navigateButton } from './cards.js';
import { clinicDay, displayOf, instantOfLocal, localDateTime, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { proposal, successCard } from './results.js';
import { hasSlot, timesOn } from './slots.js';
import { fieldLabels, itemTexts, kindLabels, proposalTitles, resultTexts, resultTitles, visitTypeLabels } from './texts.js';

const PATIENT = ['patient'] as const;
const HELP = ['help'] as const;

type Services = Pick<
  HelpServices,
  'patientBookings' | 'catalog' | 'doctors' | 'appointments' | 'examBookings' | 'attendance'
>;

const bookAppointmentArgs = bookAppointmentSchema.pick({ doctorId: true, specialtyId: true, visitType: true, startsAt: true });
const bookExamArgs = bookExamSchema.pick({ unitId: true, examTypeId: true, startsAt: true });
const bookingRef = z.object({ bookingId: z.uuid(), kind: z.enum(bookingKinds), startsAt: seenStartsAt });
const cancelArgs = bookingRef.extend({ reason: cancelAppointmentSchema.shape.reason });
const rescheduleArgs = bookingRef.extend({ newStartsAt: seenStartsAt });
const attendanceArgs = z.object({ bookingId: z.uuid(), startsAt: seenStartsAt });

const slotRefusal = (day: string, days: readonly { date: string; slots: readonly { startsAt: string }[] }[]) => ({
  response: { error: 'slot_unavailable', freeTimesThatDay: timesOn(days, day) },
});

export function registerPatientActions(registry: ToolRegistry, services: Services): void {
  const { doctors, appointments, examBookings, attendance } = services;

  const doctorSlots = (doctorId: string, userId: string, day: string, rescheduling?: string) =>
    doctors.availability(doctorId, { from: day, to: day, ...(rescheduling && { rescheduling }) }, { user: { id: userId } });

  const examSlots = (booking: { examTypeId: string; unitId: string }, userId: string, day: string, rescheduling?: string) =>
    examBookings.availability({ ...booking, from: day, to: day, ...(rescheduling && { rescheduling }) }, userId);

  const proposeBookAppointment: AssistantTool<{
    doctorId: string;
    specialtyId: string;
    visitType: VisitType;
    startsAt: string;
  }> = {
    name: 'propose_book_appointment',
    description:
      'Propose booking an appointment at a free time from doctor_availability. The user confirms on a card; the doctor then confirms the request.',
    args: z.object({
      doctorId: z.uuid(),
      specialtyId: z.uuid(),
      visitType: z.enum(visitTypes),
      startsAt: localDateTime,
    }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ doctorId, specialtyId, visitType, startsAt }, { userId, locale }) => {
      const doctor = await doctorById(services, doctorId, userId);
      if (!doctor) return { response: { error: 'doctor_not_found' } };
      const specialty = doctor.specialties.find(({ id }) => id === specialtyId);
      if (!specialty) {
        return {
          response: { error: 'specialty_not_offered', specialties: doctor.specialties.map(({ id, name }) => ({ id, name })) },
        };
      }
      if (visitType === 'follow_up' && !doctor.seenBefore) return { response: { error: 'follow_up_without_visit' } };
      if (visitType === 'first_visit' && doctor.seenBefore) return { response: { error: 'first_visit_after_visit' } };
      const instant = instantOfLocal(startsAt);
      const day = clinicDay(instant);
      const { days } = await doctorSlots(doctorId, userId, day);
      if (!hasSlot(days, instant)) return slotRefusal(day, days);
      return {
        response: { proposed: true, awaitingUserConfirmation: true },
        pendingAction: proposal(
          'book_appointment',
          { doctorId, specialtyId, visitType, startsAt: instant.toISOString() },
          proposalTitles.bookAppointment,
          [
            [fieldLabels.doctor, doctor.fullName],
            [fieldLabels.specialty, specialty.name],
            [fieldLabels.visitType, translate(visitTypeLabels[visitType], locale)],
            [fieldLabels.when, displayOf(instant, locale)],
            [fieldLabels.unit, doctor.unit.name],
          ],
          locale,
        ),
      };
    },
  };

  const proposeBookExam: AssistantTool<{ examTypeId: string; unitId: string; startsAt: string }> = {
    name: 'propose_book_exam',
    description: 'Propose booking an exam at a free time from exam_availability. The user confirms on a card.',
    args: z.object({ examTypeId: z.uuid(), unitId: z.uuid(), startsAt: localDateTime }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ examTypeId, unitId, startsAt }, { userId, locale }) => {
      const offer = await examOffer(services, examTypeId, unitId);
      if (!offer) return { response: { error: 'exam_not_offered_here' } };
      const { examType, unit } = offer;
      const instant = instantOfLocal(startsAt);
      const day = clinicDay(instant);
      const { days } = await examSlots({ examTypeId, unitId }, userId, day);
      if (!hasSlot(days, instant)) return slotRefusal(day, days);
      return {
        response: { proposed: true, awaitingUserConfirmation: true },
        pendingAction: proposal(
          'book_exam',
          { examTypeId, unitId, startsAt: instant.toISOString() },
          proposalTitles.bookExam,
          [
            [fieldLabels.exam, examType.name],
            [fieldLabels.unit, unit.name],
            [fieldLabels.when, displayOf(instant, locale)],
          ],
          locale,
        ),
      };
    },
  };

  const proposeCancel: AssistantTool<{ bookingId: string; reason?: string | undefined }> = {
    name: 'propose_cancel_booking',
    description:
      'Propose cancelling an upcoming booking of the patient (id from list_bookings). The reason is only kept for appointments. The user confirms on a card.',
    args: z.object({ bookingId: z.uuid(), reason: cancelAppointmentSchema.shape.reason }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ bookingId, reason }, { userId, locale }) => {
      const booking = await upcomingBooking(services, userId, bookingId);
      const { canCancel, cancelBlockedReason, lateCancellation } = booking.actions;
      if (!canCancel) return { response: { error: 'not_cancellable', reason: cancelBlockedReason } };
      const kept = booking.kind === 'appointment' ? reason : undefined;
      return {
        response: { proposed: true, awaitingUserConfirmation: true, lateCancellation },
        pendingAction: proposal(
          'cancel_booking',
          { bookingId, kind: booking.kind, startsAt: booking.startsAt, ...(kept && { reason: kept }) },
          booking.kind === 'exam' ? proposalTitles.cancelExam : proposalTitles.cancelAppointment,
          [
            [kindLabels[booking.kind], bookingTitle(booking)],
            [fieldLabels.when, displayOf(booking.startsAt, locale)],
            [fieldLabels.reason, kept],
            [fieldLabels.notice, lateCancellation ? translate(itemTexts.lateCancellation, locale) : null],
          ],
          locale,
        ),
      };
    },
  };

  const proposeReschedule: AssistantTool<{ bookingId: string; newStartsAt: string }> = {
    name: 'propose_reschedule_booking',
    description:
      'Propose moving an upcoming booking of the patient to a new free time (check doctor_availability or exam_availability first). The user confirms on a card.',
    args: z.object({ bookingId: z.uuid(), newStartsAt: localDateTime }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ bookingId, newStartsAt }, { userId, locale }) => {
      const booking = await upcomingBooking(services, userId, bookingId);
      const { canReschedule, rescheduleBlockedReason } = booking.actions;
      if (!canReschedule) return { response: { error: 'not_reschedulable', reason: rescheduleBlockedReason } };
      const instant = instantOfLocal(newStartsAt);
      const day = clinicDay(instant);
      const { examType, doctor } = booking;
      const target = booking.kind === 'exam' ? examType : doctor;
      if (!target) return { response: { error: 'not_reschedulable' } };
      const { days } =
        booking.kind === 'exam'
          ? await examSlots({ examTypeId: target.id, unitId: booking.unit.id }, userId, day, bookingId)
          : await doctorSlots(target.id, userId, day, bookingId);
      if (!hasSlot(days, instant)) return slotRefusal(day, days);
      return {
        response: { proposed: true, awaitingUserConfirmation: true, from: localOf(booking.startsAt) },
        pendingAction: proposal(
          'reschedule_booking',
          { bookingId, kind: booking.kind, startsAt: booking.startsAt, newStartsAt: instant.toISOString() },
          booking.kind === 'exam' ? proposalTitles.rescheduleExam : proposalTitles.rescheduleAppointment,
          [
            [kindLabels[booking.kind], bookingTitle(booking)],
            [fieldLabels.when, displayOf(booking.startsAt, locale)],
            [fieldLabels.newWhen, displayOf(instant, locale)],
            [fieldLabels.notice, booking.kind === 'appointment' ? translate(itemTexts.rescheduledToPending, locale) : null],
          ],
          locale,
        ),
      };
    },
  };

  const proposeConfirmAttendance: AssistantTool<{ bookingId: string }> = {
    name: 'propose_confirm_attendance',
    description: 'Propose confirming that the patient will attend a confirmed upcoming booking. The user confirms on a card.',
    args: z.object({ bookingId: z.uuid() }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ bookingId }, { userId, locale }) => {
      const booking = await upcomingBooking(services, userId, bookingId);
      if (!booking.actions.canConfirmAttendance) {
        return { response: { error: 'attendance_not_confirmable', alreadyConfirmed: booking.attendanceConfirmedAt !== null } };
      }
      return {
        response: { proposed: true, awaitingUserConfirmation: true },
        pendingAction: proposal(
          'confirm_attendance',
          { bookingId, startsAt: booking.startsAt },
          proposalTitles.confirmAttendance,
          [
            [kindLabels[booking.kind], bookingTitle(booking)],
            [fieldLabels.when, displayOf(booking.startsAt, locale)],
          ],
          locale,
        ),
      };
    },
  };

  const bookingsButton = (locale: Parameters<typeof navigateButton>[1]) => [navigateButton('patient.bookings', locale)];

  registry
    .register(proposeBookAppointment)
    .register(proposeBookExam)
    .register(proposeCancel)
    .register(proposeReschedule)
    .register(proposeConfirmAttendance)
    .registerExecutor({
      tool: 'book_appointment',
      args: bookAppointmentArgs,
      roles: PATIENT,
      execute: async (args, { userId, locale }) => {
        const booked = await appointments.book(userId, args);
        return successCard(
          resultTitles.appointmentRequested,
          locale,
          [displayOf(booked.startsAt, locale), resultTexts.awaitingDoctor],
          bookingsButton(locale),
        );
      },
    })
    .registerExecutor({
      tool: 'book_exam',
      args: bookExamArgs,
      roles: PATIENT,
      execute: async (args, { userId, locale }) => {
        const booked = await examBookings.book(userId, args);
        return successCard(
          resultTitles.examBooked,
          locale,
          [displayOf(booked.startsAt, locale), ...(booked.publicCode ? [resultTexts.examCode(booked.publicCode)] : [])],
          bookingsButton(locale),
        );
      },
    })
    .registerExecutor({
      tool: 'cancel_booking',
      args: cancelArgs,
      roles: PATIENT,
      execute: async ({ bookingId, kind, startsAt, reason }, { userId, locale }) => {
        const { cancellation } =
          kind === 'exam'
            ? await examBookings.cancel(bookingId, userId, { startsAt })
            : await appointments.cancel(bookingId, { userId, roles: ['patient'] }, { startsAt, ...(reason && { reason }) });
        return successCard(
          resultTitles.cancelled,
          locale,
          [displayOf(startsAt, locale), ...(cancellation?.late ? [resultTexts.lateCancellation] : [])],
          bookingsButton(locale),
        );
      },
    })
    .registerExecutor({
      tool: 'reschedule_booking',
      args: rescheduleArgs,
      roles: PATIENT,
      execute: async ({ bookingId, kind, startsAt, newStartsAt }, { userId, locale }) => {
        const input = { startsAt, newStartsAt };
        const moved =
          kind === 'exam'
            ? await examBookings.reschedule(bookingId, userId, input)
            : await appointments.reschedule(bookingId, userId, input);
        return successCard(
          resultTitles.rescheduled,
          locale,
          [displayOf(moved.startsAt, locale), ...(kind === 'appointment' ? [itemTexts.rescheduledToPending] : [])],
          bookingsButton(locale),
        );
      },
    })
    .registerExecutor({
      tool: 'confirm_attendance',
      args: attendanceArgs,
      roles: PATIENT,
      execute: async ({ bookingId, startsAt }, { userId, locale }) => {
        await attendance.confirmOwn(bookingId, userId, { startsAt });
        return successCard(resultTitles.attendanceConfirmed, locale, [displayOf(startsAt, locale)], bookingsButton(locale));
      },
    });
}
