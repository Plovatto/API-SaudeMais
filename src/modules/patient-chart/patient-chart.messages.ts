import type { Message } from '../../lib/messages.js';
import { CARE_LINK_DAYS } from './patient-chart.model.js';

export const noCareLink = {
  code: 'FORBIDDEN_NO_LINK',
  message: {
    pt: `Você só vê o histórico de um paciente com quem tem um pedido de consulta a confirmar ou uma consulta confirmada ou concluída nos últimos ${CARE_LINK_DAYS} dias.`,
    en: `You can only see the history of a patient with whom you have an appointment request to confirm or an appointment confirmed or completed in the last ${CARE_LINK_DAYS} days.`,
  } satisfies Message,
};

export const invalidCursor: Message = {
  pt: 'Cursor inválido; use o nextCursor da resposta anterior.',
  en: 'Invalid cursor; use the nextCursor from the previous response.',
};
