import '../../docs/zod-extend.js';
import { z } from 'zod';
import { emailTopics, type EmailTopic } from '../../database/schema/email-preferences.js';
import type { NotificationType } from '../../database/schema/notifications.js';
import { roles, type Role } from '../../database/schema/users.js';
import { registry } from '../../docs/registry.js';
import { localized, type Message } from '../../lib/messages.js';

export const TOPIC_ROLES: Record<EmailTopic, Role> = {
  booking_reminder: 'patient',
  booking_decision: 'patient',
  exam_result: 'patient',
  appointment_request: 'doctor',
  appointment_cancellation: 'doctor',
  user_registration: 'admin',
  clinical_document: 'patient',
  care_plan: 'patient',
};

const NOTIFICATION_TOPICS: Record<Role, Partial<Record<NotificationType, EmailTopic>>> = {
  patient: {
    appointment_confirmed: 'booking_decision',
    appointment_cancelled: 'booking_decision',
    appointment_expired: 'booking_decision',
    exam_result_available: 'exam_result',
    document_issued: 'clinical_document',
    exam_requested: 'care_plan',
    follow_up_suggested: 'care_plan',
  },
  doctor: {
    appointment_requested: 'appointment_request',
    appointment_rescheduled: 'appointment_request',
    appointment_cancelled_by_patient: 'appointment_cancellation',
    appointment_cancelled: 'appointment_cancellation',
  },
  admin: { user_registered: 'user_registration' },
};

export const topicOf = (type: NotificationType, role: Role): EmailTopic | undefined => NOTIFICATION_TOPICS[role][type];

export const topicsFor = (owned: readonly Role[]) => emailTopics.filter((topic) => owned.includes(TOPIC_ROLES[topic]));

const topic = z.enum(emailTopics).openapi({
  description:
    'Assunto do aviso: `booking_reminder` (lembrete com a antecedência definida na política em `reminderLeadHours`), `booking_decision` (confirmação, cancelamento ou pedido não confirmado), `exam_result` (resultado disponível), `appointment_request` (pedido novo ou reagendado), `appointment_cancellation` (consulta cancelada pelo paciente ou pela administração), `user_registration` (conta nova), `clinical_document` (receita, atestado ou declaração emitidos pelo médico) e `care_plan` (exames pedidos e retorno sugerido pelo médico).',
  example: 'booking_reminder',
});

export const emailPreferenceSchema = registry.register(
  'EmailPreference',
  z.object({
    topic,
    role: z.enum(roles).openapi({ description: 'Perfil a que o aviso pertence.', example: 'patient' }),
    enabled: z.boolean().openapi({ description: 'Se o e-mail é enviado. Sem escolha gravada, vale `true`.' }),
  }),
);

export const updateEmailPreferencesSchema = registry.register(
  'UpdateEmailPreferencesRequest',
  z.strictObject({
    preferences: z
      .array(z.strictObject({ topic, enabled: z.boolean() }))
      .min(1, localized({ pt: 'Envie pelo menos uma preferência.', en: 'Send at least one preference.' }))
      .max(
        emailTopics.length,
        localized({
          pt: `Envie no máximo ${emailTopics.length} preferências.`,
          en: `Send at most ${emailTopics.length} preferences.`,
        }),
      )
      .refine(
        (items) => new Set(items.map((item) => item.topic)).size === items.length,
        localized({ pt: 'Envie cada assunto uma vez.', en: 'Send each topic only once.' }),
      )
      .openapi({ example: [{ topic: 'booking_reminder', enabled: false }] }),
  }),
);

export const topicNotAvailable: { code: string; message: Message } = {
  code: 'TOPIC_NOT_AVAILABLE',
  message: {
    pt: 'Este aviso não pertence a nenhum perfil da sua conta.',
    en: 'This notification does not belong to any role on your account.',
  },
};

export type EmailPreference = z.infer<typeof emailPreferenceSchema>;
export type UpdateEmailPreferencesInput = z.infer<typeof updateEmailPreferencesSchema>;
