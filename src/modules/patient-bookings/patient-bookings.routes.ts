import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { PatientBookingsController } from './patient-bookings.controller.js';
import { patientBookingPageSchema, patientBookingsQuery, patientHomeSchema } from './patient-bookings.model.js';

const path = '/api/patient';
const errors = { 403: forbiddenResponse };

documentOperation({
  method: 'get',
  path: `${path}/home`,
  operationId: 'getPatientHome',
  tag: tags.patient.name,
  summary: 'View the patient home',
  description:
    'The next 3 bookings, the totals of the upcoming and past tabs, up to 3 completed visits that can still be rated (`pendingRatings`), the most recent notice of the patient profile and the blood pressure and weight cards, each with the most recent measurement recorded by the doctor when completing an appointment (null when there is none). Each booking carries the allowed actions and the rating (`rating`, `canRate`, `rateUntil`), as in the list. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Patient home.', schema: patientHomeSchema },
  errors,
});

documentOperation({
  method: 'get',
  path: `${path}/bookings`,
  operationId: 'listPatientBookings',
  tag: tags.patient.name,
  summary: 'List the patient bookings',
  description:
    'Appointments and exams of the logged-in patient on the tab chosen in `scope`, with filters by type and by status. Each item carries what the patient can do (`actions`), computed from the booking policy, so the client does not repeat the rules. `counts` carries the totals of both tabs, without the filters. Limit: 120 requests per minute per IP.',
  query: patientBookingsQuery,
  success: { status: 200, description: 'Page of bookings.', schema: patientBookingPageSchema },
  errors,
});

interface PatientBookingsRouterDeps {
  controller: PatientBookingsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createPatientBookingsRouter({
  controller,
  requireAuth,
  requirePatient,
}: PatientBookingsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const router = Router();
  router.get(`${path}/home`, readLimit, ...guarded(requireAuth, requirePatient), controller.home);
  router.get(`${path}/bookings`, readLimit, ...guarded(requireAuth, requirePatient), controller.page);
  return router;
}
