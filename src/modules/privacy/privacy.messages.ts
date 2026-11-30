import type { FieldConflict } from '../../lib/app-error.js';
import type { MailCopy } from '../../mail/compose.js';
import type { Localized, Message } from '../../lib/messages.js';

export const DELETION_CONFIRMATION_WORD: Message = { pt: 'EXCLUIR', en: 'DELETE' };

export const confirmationMismatch: Message = {
  pt: `Digite ${DELETION_CONFIRMATION_WORD.pt} para confirmar.`,
  en: `Type ${DELETION_CONFIRMATION_WORD.en} to confirm.`,
};

export const deletionNotAllowed = {
  code: 'ACCOUNT_DELETION_NOT_ALLOWED',
  field: '_root',
  message: {
    pt: 'Você é o único administrador ativo. Dê o perfil de administrador a outra pessoa antes de excluir sua conta.',
    en: 'You are the only active administrator. Give the administrator role to someone else before deleting your account.',
  },
} satisfies FieldConflict;

export const deletionCancelReason: Message = {
  pt: 'O paciente excluiu a conta.',
  en: 'The patient deleted their account.',
};

export const doctorDeletionCancelReason: Message = {
  pt: 'O médico encerrou a conta na clínica.',
  en: 'The doctor closed their account at the clinic.',
};

export const exportFileName: Message = { pt: 'meus-dados', en: 'my-data' };

export const privacyPolicyPath: Message = { pt: '/privacidade', en: '/en/privacy' };

export const farewellMailCopy: Localized<MailCopy> = {
  pt: {
    subject: 'Sua conta no Saúde+ foi excluída',
    heading: 'Sua conta foi excluída',
    paragraphs: [
      'Confirmamos a exclusão da sua conta no Saúde+. Seus dados pessoais foram apagados e você não consegue mais entrar com este e-mail.',
      'Os agendamentos futuros foram cancelados. Consultas, exames e resultados já registrados ficam guardados sem seus dados de contato pelo prazo que a lei exige para prontuários.',
    ],
    label: 'Ler a política de privacidade',
    footer: 'Se não foi você, fale com a clínica o quanto antes.',
  },
  en: {
    subject: 'Your Saúde+ account was deleted',
    heading: 'Your account was deleted',
    paragraphs: [
      'We confirm that your Saúde+ account was deleted. Your personal data was erased and you can no longer sign in with this e-mail.',
      'Upcoming bookings were canceled. Appointments, exams and results already recorded are kept without your contact details for the period the law requires for medical records.',
    ],
    label: 'Read the privacy policy',
    footer: "If this wasn't you, contact the clinic as soon as possible.",
  },
};
