import type { NotificationParams, NotificationType } from '../../database/schema/notifications.js';
import type { Role } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import type { Message } from '../../lib/messages.js';
import { formatCivilDay } from '../../lib/time.js';

export interface NoticeContext {
  at: Message;
  params: NotificationParams;
  role: Role;
}

interface NoticeCopy {
  subject: Message;
  body: (context: NoticeContext) => Message;
  label: Message;
}

export const dated = (when: string): Message => ({ pt: when && ` de ${when}`, en: when && ` on ${when}` });

export const greeting = (firstName: string): Message => ({ pt: `Olá, ${firstName}.`, en: `Hello, ${firstName}.` });

export const preferenceFooter = (profileUrl: string): Message => ({
  pt: `Você recebe este e-mail porque este aviso está ligado no seu perfil. Para parar, desligue em ${profileUrl}.`,
  en: `You get this e-mail because this notification is on in your profile. To stop it, turn it off at ${profileUrl}.`,
});

const CANCELLERS: Record<string, Message> = {
  patient: { pt: ' pelo paciente', en: ' by the patient' },
  doctor: { pt: ' pelo médico', en: ' by the doctor' },
  admin: { pt: ' pela administração', en: ' by the administration' },
  system: { pt: ' pelo sistema', en: ' by the system' },
};

const NO_CANCELLER: Message = { pt: '', en: '' };

const DOCUMENT_KINDS: Record<string, Message> = {
  prescription: { pt: 'uma receita', en: 'a prescription' },
  certificate: { pt: 'um atestado', en: 'a medical certificate' },
  attendance_declaration: { pt: 'uma declaração de comparecimento', en: 'an attendance declaration' },
};

const ANY_DOCUMENT: Message = { pt: 'um documento', en: 'a document' };

const agendaLabel: Message = { pt: 'Abrir a agenda', en: 'Open the schedule' };
const bookingsLabel: Message = { pt: 'Ver meus agendamentos', en: 'See my bookings' };

export const NOTICE_COPY: Record<NotificationType, NoticeCopy> = {
  appointment_requested: {
    subject: { pt: 'Novo pedido de consulta', en: 'New appointment request' },
    body: ({ at }) => ({
      pt: `Há um pedido de consulta${at.pt} aguardando sua confirmação.`,
      en: `There is an appointment request${at.en} awaiting your confirmation.`,
    }),
    label: agendaLabel,
  },
  appointment_rescheduled: {
    subject: { pt: 'Pedido de consulta reagendado', en: 'Appointment request rescheduled' },
    body: ({ at }) => ({
      pt: `O paciente pediu um novo horário: consulta${at.pt}.`,
      en: `The patient asked for a new time: appointment${at.en}.`,
    }),
    label: agendaLabel,
  },
  appointment_cancelled_by_patient: {
    subject: { pt: 'Consulta cancelada pelo paciente', en: 'Appointment cancelled by the patient' },
    body: ({ at }) => ({
      pt: `A consulta${at.pt} foi cancelada pelo paciente.`,
      en: `The appointment${at.en} was cancelled by the patient.`,
    }),
    label: agendaLabel,
  },
  appointment_confirmed: {
    subject: { pt: 'Consulta confirmada', en: 'Appointment confirmed' },
    body: ({ at }) => ({
      pt: `Sua consulta${at.pt} foi confirmada pelo médico.`,
      en: `Your appointment${at.en} was confirmed by the doctor.`,
    }),
    label: bookingsLabel,
  },
  appointment_cancelled: {
    subject: { pt: 'Agendamento cancelado', en: 'Booking cancelled' },
    body: ({ at, params, role }) => {
      const by = CANCELLERS[String(params.cancelledByRole)] ?? NO_CANCELLER;
      const patient = role === 'patient';
      return {
        pt: `O agendamento${at.pt} foi cancelado${by.pt}.${patient ? ' Você pode agendar outro horário quando quiser.' : ''}`,
        en: `The booking${at.en} was cancelled${by.en}.${patient ? ' You can book another time whenever you like.' : ''}`,
      };
    },
    label: { pt: 'Ver os agendamentos', en: 'See the bookings' },
  },
  appointment_expired: {
    subject: { pt: 'Pedido de consulta não confirmado', en: 'Appointment request not confirmed' },
    body: ({ at }) => ({
      pt: `O pedido de consulta${at.pt} não foi confirmado a tempo. Escolha outro horário.`,
      en: `The appointment request${at.en} was not confirmed in time. Choose another time.`,
    }),
    label: { pt: 'Agendar consulta', en: 'Book an appointment' },
  },
  exam_result_available: {
    subject: { pt: 'Resultado de exame disponível', en: 'Exam result available' },
    body: ({ at }) => ({
      pt: `O resultado do seu exame${at.pt} já pode ser consultado.`,
      en: `The result of your exam${at.en} is now available.`,
    }),
    label: { pt: 'Ver o resultado', en: 'See the result' },
  },
  exam_requested: {
    subject: { pt: 'Exames pedidos pelo médico', en: 'Exams requested by your doctor' },
    body: ({ at, params }) =>
      params.count === 1
        ? {
            pt: `Na consulta${at.pt}, o médico pediu um exame. Agende quando puder.`,
            en: `At your appointment${at.en}, the doctor requested an exam. Book it when you can.`,
          }
        : {
            pt: `Na consulta${at.pt}, o médico pediu ${String(params.count)} exames. Agende quando puder.`,
            en: `At your appointment${at.en}, the doctor requested ${String(params.count)} exams. Book them when you can.`,
          },
    label: { pt: 'Ver os cuidados pendentes', en: 'See pending care' },
  },
  follow_up_suggested: {
    subject: { pt: 'Retorno sugerido pelo médico', en: 'Follow-up suggested by your doctor' },
    body: ({ at, params }) => {
      const due = (locale: Locale) => (typeof params.dueOn === 'string' ? formatCivilDay(params.dueOn, locale) : '');
      return {
        pt: `Na consulta${at.pt}, o médico sugeriu um retorno até ${due('pt')}. Agende quando puder.`,
        en: `At your appointment${at.en}, the doctor suggested a follow-up by ${due('en')}. Book it when you can.`,
      };
    },
    label: { pt: 'Agendar o retorno', en: 'Book the follow-up' },
  },
  user_registered: {
    subject: { pt: 'Nova conta no Saúde+', en: 'New account on Saúde+' },
    body: () => ({
      pt: 'Uma nova pessoa criou uma conta de paciente no Saúde+.',
      en: 'A new person created a patient account on Saúde+.',
    }),
    label: { pt: 'Ver usuários', en: 'See users' },
  },
  document_issued: {
    subject: { pt: 'Novo documento da sua consulta', en: 'New document from your appointment' },
    body: ({ at, params }) => {
      const kind = DOCUMENT_KINDS[String(params.kind)] ?? ANY_DOCUMENT;
      return {
        pt: `O médico emitiu ${kind.pt} da sua consulta${at.pt}. Você pode baixar o PDF no detalhe do agendamento.`,
        en: `The doctor issued ${kind.en} for your appointment${at.en}. You can download the PDF from the booking details.`,
      };
    },
    label: { pt: 'Ver o documento', en: 'See the document' },
  },
};

interface ReminderFacts {
  kind: 'appointment' | 'exam';
  doctorName: string | null;
  unitName: string;
  unitAddress: string;
}

export const reminderTitle = ({ kind }: Pick<ReminderFacts, 'kind'>): Message =>
  kind === 'exam'
    ? { pt: 'Lembrete do seu exame', en: 'Your exam reminder' }
    : { pt: 'Lembrete do seu agendamento', en: 'Your appointment reminder' };

export const reminderBody = ({ kind, doctorName, unitName, unitAddress }: ReminderFacts, when: string): Message => {
  const what: Message =
    kind === 'exam'
      ? { pt: 'seu exame', en: 'your exam' }
      : { pt: `sua consulta com ${doctorName ?? 'o médico'}`, en: `your appointment with ${doctorName ?? 'the doctor'}` };
  return {
    pt: `Lembrete: ${what.pt} é ${when}, na ${unitName} (${unitAddress}).`,
    en: `Reminder: ${what.en} is on ${when}, at ${unitName} (${unitAddress}).`,
  };
};

export const reminderAdvice: Message = {
  pt: 'Chegue 15 minutos antes e leve um documento com foto.',
  en: 'Arrive 15 minutes early and bring a photo ID.',
};

export const attendanceRequest: Message = {
  pt: 'Você vai comparecer? Confirme sua presença ou avise se não puder ir, para liberarmos o horário para outra pessoa.',
  en: 'Will you be there? Confirm your attendance or let us know if you cannot go, so we can offer the time to someone else.',
};

export const confirmAttendanceLabel: Message = { pt: 'Confirmar presença', en: 'Confirm attendance' };

export const cannotAttendLabel: Message = { pt: 'Não vou poder ir', en: 'I can’t go' };
