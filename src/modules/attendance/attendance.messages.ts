import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';

export const invalidAttendanceToken: Message = {
  pt: 'Este link de presença é inválido. Confira o endereço recebido por e-mail.',
  en: 'This attendance link is invalid. Check the address you got by e-mail.',
};

export const attendanceLinkExpired: FieldConflict = {
  code: 'ATTENDANCE_LINK_EXPIRED',
  field: 'token',
  message: {
    pt: 'Este link não vale mais: o agendamento já passou, mudou ou foi cancelado. Entre no app para ver seus agendamentos.',
    en: 'This link is no longer valid: the booking has passed, changed or was cancelled. Sign in to see your bookings.',
  },
};

export const attendanceNotConfirmable: FieldConflict = {
  code: 'INVALID_STATE',
  field: '_root',
  message: {
    pt: 'Este agendamento mudou ou não aceita mais confirmação de presença. Atualize a página.',
    en: 'This booking has changed or can no longer be confirmed. Refresh the page.',
  },
};

export const bookingNotFound: Message = { pt: 'Agendamento não encontrado.', en: 'Booking not found.' };
