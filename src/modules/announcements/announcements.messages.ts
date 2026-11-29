import type { Message } from '../../lib/messages.js';

export const announcementNotFound: Message = { pt: 'Comunicado não encontrado.', en: 'Announcement not found.' };

export const endNotAfterStart: Message = {
  pt: 'O fim precisa ser depois do início.',
  en: 'The end must be after the start.',
};

export const unknownUnits: Message = {
  pt: 'Escolha unidades cadastradas.',
  en: 'Choose registered units.',
};

export const unknownSpecialties: Message = {
  pt: 'Escolha especialidades cadastradas.',
  en: 'Choose registered specialties.',
};

export const targetsNeedPeople: Message = {
  pt: 'Unidades e especialidades valem para pacientes e médicos; inclua um desses perfis.',
  en: 'Units and specialties apply to patients and doctors; include one of these roles.',
};
