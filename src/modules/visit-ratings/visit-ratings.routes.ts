import { Router, type RequestHandler } from 'express';
import { conflictResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { VisitRatingsController } from './visit-ratings.controller.js';
import { ratedBookingNotFound, ratingConflicts } from './visit-ratings.messages.js';
import { RATING_WINDOW_DAYS, rateVisitSchema, visitRatingSchema } from './visit-ratings.model.js';

const path = '/api/patient/bookings/:id/rating';

documentOperation({
  method: 'post',
  path: '/api/patient/bookings/{id}/rating',
  operationId: 'rateVisit',
  tag: tags.patient.name,
  summary: 'Avaliar um atendimento',
  description: `Guarda a avaliação do paciente para uma consulta ou exame concluído: nota de 1 a 5, etiquetas fixas e comentário opcional, que é traduzido na leitura para quem lê em outro idioma. Só o paciente do agendamento avalia, só depois de concluído (\`NOT_COMPLETED\`) e até ${RATING_WINDOW_DAYS} dias da conclusão (\`RATING_WINDOW_CLOSED\`). Cada agendamento aceita uma avaliação, que não muda depois de enviada; a segunda tentativa, mesmo simultânea, recebe \`ALREADY_RATED\`. Os relatórios do administrador mostram as notas por médico e unidade e os comentários sem identificar o paciente. Para os demais usuários, o agendamento responde como inexistente. Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: rateVisitSchema,
  success: { status: 201, description: 'Avaliação guardada.', schema: visitRatingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(ratedBookingNotFound),
    409: {
      ...conflictResponse(ratingConflicts.alreadyRated, ratingConflicts.notCompleted, ratingConflicts.windowClosed),
      description: `O agendamento já foi avaliado (\`ALREADY_RATED\`), ainda não foi concluído (\`NOT_COMPLETED\`) ou a conclusão foi há mais de ${RATING_WINDOW_DAYS} dias (\`RATING_WINDOW_CLOSED\`).`,
    },
  },
});

interface VisitRatingsRouterDeps {
  controller: VisitRatingsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createVisitRatingsRouter({ controller, requireAuth, requirePatient }: VisitRatingsRouterDeps): Router {
  const writeLimit = limitRequests(60);
  const router = Router();
  router.post(path, writeLimit, noStore, requireAuth, requirePatient, controller.rate);
  return router;
}
