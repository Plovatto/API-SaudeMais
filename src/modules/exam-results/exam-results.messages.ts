import type { Message } from '../../lib/messages.js';

export const resultNotFound: Message = { pt: 'Resultado não encontrado.', en: 'Result not found.' };

export const noExamReview = {
  code: 'FORBIDDEN_NO_LINK',
  message: {
    pt: 'Você só vê os resultados de um paciente com quem tem uma consulta de avaliação de exames confirmada ou concluída nos últimos 30 dias.',
    en: 'You can only see the results of a patient with whom you have an exam review appointment that was confirmed or completed in the last 30 days.',
  } satisfies Message,
};
