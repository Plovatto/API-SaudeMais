import { Router, type RequestHandler } from 'express';
import { conflictResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { guarded } from '../../middleware/auth.js';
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
  summary: 'Rate a visit',
  description: `Stores the patient rating for a completed appointment or exam: a score from 1 to 5, fixed tags and an optional comment, which is translated on read for anyone reading in another language. Only the patient of the booking can rate, only after it is completed (\`NOT_COMPLETED\`) and within ${RATING_WINDOW_DAYS} days of completion (\`RATING_WINDOW_CLOSED\`). Each booking accepts one rating, which does not change after being submitted; a second attempt, even a simultaneous one, receives \`ALREADY_RATED\`. The admin reports show the scores by doctor and unit and the comments without identifying the patient. For all other users, the booking responds as nonexistent. Limit: 60 requests per minute per IP.`,
  params: idParams,
  body: rateVisitSchema,
  success: { status: 201, description: 'Rating stored.', schema: visitRatingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(ratedBookingNotFound),
    409: {
      ...conflictResponse(ratingConflicts.alreadyRated, ratingConflicts.notCompleted, ratingConflicts.windowClosed),
      description: `The booking has already been rated (\`ALREADY_RATED\`), is not completed yet (\`NOT_COMPLETED\`) or was completed more than ${RATING_WINDOW_DAYS} days ago (\`RATING_WINDOW_CLOSED\`).`,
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
  router.post(path, writeLimit, ...guarded(requireAuth, requirePatient), controller.rate);
  return router;
}
