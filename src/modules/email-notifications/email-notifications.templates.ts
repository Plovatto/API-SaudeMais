import type { NotificationParams, NotificationType } from '../../database/schema/notifications.js';
import type { Role } from '../../database/schema/users.js';
import { BRAND } from '../../lib/brand.js';
import { perLocale, recipientLocale, type Locale } from '../../lib/locale.js';
import { translate } from '../../lib/messages.js';
import { clinicDateTime, CLINIC_TIME_ZONE, HOUR_STYLE } from '../../lib/time.js';
import { composeMail } from '../../mail/compose.js';
import type { MailMessage } from '../../mail/index.js';
import {
  attendanceRequest,
  cannotAttendLabel,
  confirmAttendanceLabel,
  dated,
  greeting,
  NOTICE_COPY,
  preferenceFooter,
  reminderAdvice,
  reminderBody,
  reminderTitle,
} from './email-notifications.messages.js';
import type { Recipient, Reminder } from './email-notifications.repository.js';

const AREAS: Record<Role, string> = { patient: '/paciente', doctor: '/medico', admin: '/admin' };

const longDate = perLocale(
  (tag, locale) =>
    new Intl.DateTimeFormat(tag, {
      timeZone: CLINIC_TIME_ZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      hour: HOUR_STYLE[locale],
      minute: '2-digit',
    }),
);

const startOf = ({ startsAt }: NotificationParams, locale: Locale) =>
  typeof startsAt === 'string' && !Number.isNaN(Date.parse(startsAt))
    ? clinicDateTime(locale).format(new Date(startsAt))
    : '';

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? '';

const agenda = () => '/medico/agenda';
const bookingsPage = () => '/paciente/agendamentos';
const carePlan = () => '/paciente';

const NOTICE_PATHS: Record<NotificationType, (bookingId: string | null, role: Role) => string> = {
  appointment_requested: agenda,
  appointment_rescheduled: agenda,
  appointment_cancelled_by_patient: agenda,
  appointment_confirmed: bookingsPage,
  appointment_cancelled: (_bookingId, role) => (role === 'patient' ? bookingsPage() : agenda()),
  appointment_expired: () => '/paciente/consultas/nova',
  exam_result_available: (bookingId) => (bookingId ? `/paciente/exames/${bookingId}/resultado` : bookingsPage()),
  user_registered: () => '/admin/usuarios',
  document_issued: (bookingId) => (bookingId ? `${bookingsPage()}?aba=realizados&id=${bookingId}` : bookingsPage()),
  exam_requested: carePlan,
  follow_up_suggested: carePlan,
};

const footerFor = (appUrl: string, role: Role, locale: Locale) =>
  translate(preferenceFooter(`${appUrl}${AREAS[role]}/perfil`), locale);

export function noticeText(type: NotificationType, params: NotificationParams, role: Role, locale: Locale) {
  const copy = NOTICE_COPY[type];
  return {
    title: translate(copy.subject, locale),
    body: translate(copy.body({ at: dated(startOf(params, locale)), params, role }), locale),
  };
}

export function noticeEmail(
  type: NotificationType,
  params: NotificationParams,
  bookingId: string | null,
  role: Role,
  recipient: Recipient,
  appUrl: string,
): MailMessage {
  const locale = recipientLocale(recipient.locale);
  const copy = NOTICE_COPY[type];
  const { title: subject, body } = noticeText(type, params, role, locale);
  return composeMail({
    to: recipient.email,
    locale,
    subject: `${subject} · ${BRAND}`,
    heading: subject,
    paragraphs: [translate(greeting(firstName(recipient.fullName)), locale), body],
    link: { href: `${appUrl}${NOTICE_PATHS[type](bookingId, role)}`, label: translate(copy.label, locale) },
    footer: footerFor(appUrl, role, locale),
  });
}

export function reminderEmail(reminder: Reminder, appUrl: string): MailMessage {
  const locale = recipientLocale(reminder.locale);
  const title = translate(reminderTitle(reminder), locale);
  const attendanceLink = `${appUrl}/presenca#token=${reminder.attendanceToken}`;
  return composeMail({
    to: reminder.email,
    locale,
    subject: `${title} · ${BRAND}`,
    heading: title,
    paragraphs: [
      translate(greeting(firstName(reminder.fullName)), locale),
      translate(reminderBody(reminder, longDate(locale).format(reminder.startsAt)), locale),
      translate(reminderAdvice, locale),
      translate(attendanceRequest, locale),
    ],
    link: { href: attendanceLink, label: translate(confirmAttendanceLabel, locale) },
    secondaryLink: { href: `${attendanceLink}&action=cancel`, label: translate(cannotAttendLabel, locale) },
    footer: footerFor(appUrl, 'patient', locale),
  });
}
