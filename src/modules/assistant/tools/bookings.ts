import { notFound } from '../../../lib/app-error.js';
import type { Locale } from '../../../lib/locale.js';
import { translate } from '../../../lib/messages.js';
import { bookingNotFound } from '../../attendance/attendance.messages.js';
import type { PatientBookingPage } from '../../patient-bookings/patient-bookings.model.js';
import type { BookingStatus } from '../../../database/schema/bookings.js';
import type { badgeTones } from '../assistant.cards.js';
import { untrusted } from '../assistant.untrusted.js';
import { navigateButton, present, type ListItem } from './cards.js';
import { displayOf, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { statusLabels } from './texts.js';

export type PatientBooking = PatientBookingPage['items'][number];

const MAX_UPCOMING = 50;

const STATUS_TONES: Record<BookingStatus, (typeof badgeTones)[number]> = {
  pending: 'warning',
  confirmed: 'success',
  cancelled: 'error',
  completed: 'neutral',
  no_show: 'error',
  expired: 'neutral',
};

export function bookingTitle({ kind, examType, specialty, doctor }: PatientBooking): string {
  if (kind === 'exam') return examType?.name ?? '';
  return [specialty?.name, doctor?.fullName].filter(Boolean).join(' · ');
}

export function bookingSummary(booking: PatientBooking): Record<string, unknown> {
  const { id, kind, status, startsAt, doctor, specialty, examType, unit, hasResult, attendanceConfirmedAt, actions } =
    booking;
  return present({
    id,
    kind,
    status,
    startsAt: localOf(startsAt),
    doctor: doctor && untrusted(doctor.fullName),
    specialty: specialty?.name,
    exam: examType?.name,
    unit: unit.name,
    hasResult: hasResult || undefined,
    attendanceConfirmed: attendanceConfirmedAt !== null || undefined,
    canCancel: actions.canCancel,
    lateCancellation: actions.lateCancellation || undefined,
    canReschedule: actions.canReschedule,
    reschedulesLeft: actions.reschedulesLeft,
    canConfirmAttendance: actions.canConfirmAttendance,
  });
}

export function bookingItem(booking: PatientBooking, locale: Locale): ListItem {
  const { id, kind, status, startsAt, unit, hasResult, actions } = booking;
  const buttons = [
    ...(actions.canReschedule
      ? [navigateButton(kind === 'exam' ? 'patient.reschedule-exam' : 'patient.reschedule-appointment', locale, id)]
      : []),
    ...(hasResult ? [navigateButton('patient.exam-result', locale, id)] : []),
  ];
  return {
    id,
    title: bookingTitle(booking),
    subtitle: displayOf(startsAt, locale),
    meta: unit.name,
    badge: { label: translate(statusLabels[status], locale), tone: STATUS_TONES[status] },
    ...(buttons.length > 0 && { buttons }),
  };
}

export async function upcomingBooking(
  { patientBookings }: Pick<HelpServices, 'patientBookings'>,
  patientId: string,
  bookingId: string,
): Promise<PatientBooking> {
  const page = await patientBookings.page(patientId, { scope: 'upcoming', page: 1, pageSize: MAX_UPCOMING });
  const booking = page.items.find(({ id }) => id === bookingId);
  if (!booking) throw notFound(bookingNotFound);
  return booking;
}

export async function doctorById({ doctors }: Pick<HelpServices, 'doctors'>, doctorId: string, patientId: string) {
  const [doctor] = (await doctors.page({ id: doctorId, page: 1, pageSize: 1 }, patientId)).items;
  return doctor ?? null;
}

export async function examOffer({ catalog }: Pick<HelpServices, 'catalog'>, examTypeId: string, unitId: string) {
  const [examTypes, units] = await Promise.all([catalog.activeExamTypes(), catalog.activeUnits(examTypeId)]);
  const examType = examTypes.find(({ id }) => id === examTypeId);
  const unit = units.find(({ id }) => id === unitId);
  return examType && unit ? { examType, unit } : null;
}
