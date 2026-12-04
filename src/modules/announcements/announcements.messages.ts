import type { Message } from '../../lib/messages.js';

export const announcementNotFound: Message = { pt: 'Comunicado não encontrado.', en: 'Announcement not found.' };

export const endNotAfterStart: Message = {
  pt: 'O fim precisa ser depois do início.',
  en: 'The end must be after the start.',
};

export const endInThePast: Message = {
  pt: 'O fim precisa ser uma data futura.',
  en: 'The end must be in the future.',
};

export const unknownUnits: Message = {
  pt: 'Escolha unidades ativas.',
  en: 'Choose active units.',
};

export const unknownSpecialties: Message = {
  pt: 'Escolha especialidades ativas.',
  en: 'Choose active specialties.',
};

export const targetsNeedPeople: Message = {
  pt: 'Unidades e especialidades valem para pacientes e médicos; inclua um desses perfis.',
  en: 'Units and specialties apply to patients and doctors; include one of these roles.',
};
