import type { BookingKind, BookingStatus, VisitType } from '../../../database/schema/bookings.js';
import type { Role } from '../../../database/schema/users.js';
import type { Message } from '../../../lib/messages.js';
import type { AssistantScreen } from '../assistant.cards.js';

export const screenLabels: Record<AssistantScreen, Message> = {
  'patient.home': { pt: 'Início', en: 'Home' },
  'patient.bookings': { pt: 'Meus agendamentos', en: 'My bookings' },
  'patient.new-appointment': { pt: 'Agendar consulta', en: 'Book appointment' },
  'patient.new-exam': { pt: 'Agendar exame', en: 'Book exam' },
  'patient.health': { pt: 'Minha saúde', en: 'My health' },
  'patient.profile': { pt: 'Meu perfil', en: 'My profile' },
  'patient.reschedule-appointment': { pt: 'Reagendar', en: 'Reschedule' },
  'patient.reschedule-exam': { pt: 'Reagendar', en: 'Reschedule' },
  'patient.exam-result': { pt: 'Ver resultado', en: 'View result' },
  'doctor.home': { pt: 'Início', en: 'Home' },
  'doctor.agenda': { pt: 'Agenda', en: 'Agenda' },
  'doctor.availability': { pt: 'Horários de atendimento', en: 'Office hours' },
  'doctor.profile': { pt: 'Meu perfil', en: 'My profile' },
  'doctor.patient': { pt: 'Abrir histórico', en: 'Open history' },
  'admin.home': { pt: 'Painel', en: 'Dashboard' },
  'admin.users': { pt: 'Usuários', en: 'Users' },
  'admin.user': { pt: 'Abrir cadastro', en: 'Open account' },
  'admin.reports': { pt: 'Relatórios', en: 'Reports' },
  'admin.settings': { pt: 'Configurações', en: 'Settings' },
  'admin.audit': { pt: 'Auditoria', en: 'Audit log' },
  'admin.profile': { pt: 'Meu perfil', en: 'My profile' },
  notifications: { pt: 'Notificações', en: 'Notifications' },
};

export const visitTypeLabels: Record<VisitType, Message> = {
  first_visit: { pt: 'Primeira consulta', en: 'First visit' },
  routine: { pt: 'Rotina', en: 'Routine' },
  follow_up: { pt: 'Retorno', en: 'Follow-up' },
  exam_review: { pt: 'Avaliação de exames', en: 'Exam review' },
};

export const statusLabels: Record<BookingStatus, Message> = {
  pending: { pt: 'Aguardando confirmação', en: 'Awaiting confirmation' },
  confirmed: { pt: 'Confirmado', en: 'Confirmed' },
  cancelled: { pt: 'Cancelado', en: 'Cancelled' },
  completed: { pt: 'Realizado', en: 'Completed' },
  no_show: { pt: 'Falta', en: 'No-show' },
  expired: { pt: 'Não confirmado a tempo', en: 'Not confirmed in time' },
};

export const kindLabels: Record<BookingKind, Message> = {
  appointment: { pt: 'Consulta', en: 'Appointment' },
  exam: { pt: 'Exame', en: 'Exam' },
};

export const roleLabels: Record<Role, Message> = {
  patient: { pt: 'Paciente', en: 'Patient' },
  doctor: { pt: 'Médico', en: 'Doctor' },
  admin: { pt: 'Administrador', en: 'Administrator' },
};

export const accountStatusLabels = {
  active: { pt: 'Ativo', en: 'Active' },
  inactive: { pt: 'Inativo', en: 'Inactive' },
  deleted: { pt: 'Conta excluída', en: 'Account deleted' },
} satisfies Record<string, Message>;

export const fieldLabels = {
  doctor: { pt: 'Médico', en: 'Doctor' },
  specialty: { pt: 'Especialidade', en: 'Specialty' },
  visitType: { pt: 'Tipo de consulta', en: 'Visit type' },
  exam: { pt: 'Exame', en: 'Exam' },
  unit: { pt: 'Unidade', en: 'Location' },
  when: { pt: 'Quando', en: 'When' },
  newWhen: { pt: 'Novo horário', en: 'New time' },
  reason: { pt: 'Motivo', en: 'Reason' },
  patient: { pt: 'Paciente', en: 'Patient' },
  date: { pt: 'Data', en: 'Date' },
  notice: { pt: 'Atenção', en: 'Note' },
  notifications: { pt: 'Notificações', en: 'Notifications' },
} satisfies Record<string, Message>;

export const listTitles = {
  upcoming: { pt: 'Próximos agendamentos', en: 'Upcoming bookings' },
  past: { pt: 'Histórico de agendamentos', en: 'Booking history' },
  specialties: { pt: 'Especialidades', en: 'Specialties' },
  doctors: { pt: 'Médicos', en: 'Doctors' },
  examTypes: { pt: 'Exames', en: 'Exams' },
  units: { pt: 'Unidades', en: 'Locations' },
  notifications: { pt: 'Notificações', en: 'Notifications' },
  results: { pt: 'Resultados de exames', en: 'Exam results' },
  documents: { pt: 'Documentos', en: 'Documents' },
  agenda: { pt: 'Agenda', en: 'Agenda' },
  patients: { pt: 'Pacientes', en: 'Patients' },
  users: { pt: 'Usuários', en: 'Users' },
  freeTimes: { pt: 'Horários livres', en: 'Free times' },
} satisfies Record<string, Message>;

export const emptyTexts = {
  bookings: { pt: 'Nenhum agendamento.', en: 'No bookings.' },
  list: { pt: 'Nada encontrado.', en: 'Nothing found.' },
  notifications: { pt: 'Nenhuma notificação.', en: 'No notifications.' },
  results: { pt: 'Nenhum resultado disponível.', en: 'No results available.' },
  documents: { pt: 'Nenhum documento.', en: 'No documents.' },
  agenda: { pt: 'Nenhuma consulta no período.', en: 'No appointments in this period.' },
  freeTimes: { pt: 'Nenhum horário livre no período.', en: 'No free times in this period.' },
} satisfies Record<string, Message>;

export const itemTexts = {
  historyOf: (name: string): Message => ({ pt: `Histórico de ${name}`, en: `History of ${name}` }),
  unread: { pt: 'Nova', en: 'New' },
  notificationsToMark: (count: number): Message => ({
    pt: `${count} notificação(ões) não lida(s)`,
    en: `${count} unread notification(s)`,
  }),
  amended: { pt: 'Retificado', en: 'Amended' },
  revoked: { pt: 'Revogado', en: 'Revoked' },
  awaitingSignature: { pt: 'Aguardando assinatura', en: 'Awaiting signature' },
  downloadPdf: { pt: 'Baixar PDF', en: 'Download PDF' },
  lateCancellation: {
    pt: 'Cancelamento dentro do prazo mínimo fica registrado como tardio.',
    en: 'Cancelling inside the minimum deadline is recorded as late.',
  },
  rescheduledToPending: {
    pt: 'A consulta volta a aguardar a confirmação do médico.',
    en: 'The appointment goes back to awaiting the doctor’s confirmation.',
  },
};

export const proposalTitles = {
  bookAppointment: { pt: 'Agendar consulta', en: 'Book appointment' },
  bookExam: { pt: 'Agendar exame', en: 'Book exam' },
  cancelAppointment: { pt: 'Cancelar consulta', en: 'Cancel appointment' },
  cancelExam: { pt: 'Cancelar exame', en: 'Cancel exam' },
  rescheduleAppointment: { pt: 'Reagendar consulta', en: 'Reschedule appointment' },
  rescheduleExam: { pt: 'Reagendar exame', en: 'Reschedule exam' },
  confirmAttendance: { pt: 'Confirmar presença', en: 'Confirm attendance' },
  confirm: { pt: 'Confirmar consulta', en: 'Confirm appointment' },
  complete: { pt: 'Concluir consulta', en: 'Complete appointment' },
  no_show: { pt: 'Registrar falta', en: 'Record no-show' },
  timeOff: { pt: 'Bloquear data', en: 'Block date' },
  markNotificationsRead: { pt: 'Marcar notificações como lidas', en: 'Mark notifications as read' },
} satisfies Record<string, Message>;

export const resultTitles = {
  appointmentRequested: { pt: 'Pedido de consulta enviado', en: 'Appointment request sent' },
  examBooked: { pt: 'Exame agendado', en: 'Exam booked' },
  cancelled: { pt: 'Agendamento cancelado', en: 'Booking cancelled' },
  rescheduled: { pt: 'Agendamento reagendado', en: 'Booking rescheduled' },
  attendanceConfirmed: { pt: 'Presença confirmada', en: 'Attendance confirmed' },
  confirm: { pt: 'Consulta confirmada', en: 'Appointment confirmed' },
  complete: { pt: 'Consulta concluída', en: 'Appointment completed' },
  no_show: { pt: 'Falta registrada', en: 'No-show recorded' },
  timeOff: { pt: 'Data bloqueada', en: 'Date blocked' },
  notificationsRead: { pt: 'Notificações marcadas como lidas', en: 'Notifications marked as read' },
} satisfies Record<string, Message>;

export const resultTexts = {
  awaitingDoctor: {
    pt: 'Avisaremos quando o médico confirmar.',
    en: 'We will let you know when the doctor confirms.',
  },
  examCode: (code: string): Message => ({
    pt: `Apresente o código ${code} na unidade.`,
    en: `Show the code ${code} at the location.`,
  }),
  lateCancellation: {
    pt: 'Ficou registrado como cancelamento tardio, porque o prazo mínimo já tinha passado.',
    en: 'It was recorded as a late cancellation, because the minimum deadline had already passed.',
  },
  timeOffWarnings: (count: number): Message => ({
    pt: `${count} consulta(s) já marcada(s) nesse dia continuam marcadas; decida o que fazer com cada uma na agenda.`,
    en: `${count} appointment(s) already booked that day stay booked; decide what to do with each one in the agenda.`,
  }),
};

export const slotPrompts = {
  appointment: (doctor: string, day: string, time: string): Message => ({
    pt: `Agendar com ${doctor} em ${day} às ${time}`,
    en: `Book with ${doctor} on ${day} at ${time}`,
  }),
  exam: (exam: string, unit: string, day: string, time: string): Message => ({
    pt: `Agendar ${exam} em ${unit} em ${day} às ${time}`,
    en: `Book ${exam} at ${unit} on ${day} at ${time}`,
  }),
  reschedule: (day: string, time: string): Message => ({
    pt: `Remarcar para ${day} às ${time}`,
    en: `Reschedule to ${day} at ${time}`,
  }),
};
