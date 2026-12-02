import { Router, type RequestHandler } from 'express';
import { forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { DoctorsController } from './doctors.controller.js';
import { doctorNotFound } from './doctors.messages.js';
import {
  availabilityQuery,
  availabilitySchema,
  doctorPageSchema,
  doctorsQuery,
  MAX_AVAILABILITY_DAYS,
} from './doctors.model.js';

documentOperation({
  method: 'get',
  path: '/api/doctors',
  operationId: 'listDoctors',
  tag: tags.scheduling.name,
  summary: 'List doctors',
  description:
    'Doctors who see patients, in alphabetical order, with all active specialties (in the doctor\'s order, primary first, each with the RQE when provided), unit and professional registration. `specialtyId` returns the doctors who cover that specialty among any of theirs, `id` returns a single doctor and `search` looks in the name, ignoring accents and letter case. Only active accounts with a doctor profile, at least one active specialty and an active unit appear. Limit: 120 requests per minute per IP.',
  query: doctorsQuery,
  success: { status: 200, description: 'Page of doctors.', schema: doctorPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/doctors/{id}/availability',
  operationId: 'getDoctorAvailability',
  tag: tags.scheduling.name,
  summary: 'View the free slots of a doctor',
  description: `Free slots of the doctor between \`from\` and \`to\` (São Paulo dates, up to ${MAX_AVAILABILITY_DAYS} days at a time), grouped by day. Each slot lasts the appointment time chosen by the doctor or, with no choice, the one from the specialty, starts at the beginning of one of the doctor's ranges in steps of that duration and fits entirely within the range and the unit hours. Slots before the minimum notice, after the booking policy horizon or already taken do not appear, and days blocked by the doctor or with no slot are left out. To book, send the \`startsAt\` received, without building the time on the client. On the reschedule screen, send \`rescheduling\` with the appointment id: it stops occupying the schedule in the list, and its current time appears as a slot. Limit: 120 requests per minute per IP.`,
  params: idParams,
  query: availabilityQuery,
  success: { status: 200, description: 'Days with free slots.', schema: availabilitySchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(doctorNotFound) },
});

interface DoctorsRouterDeps {
  controller: DoctorsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createDoctorsRouter({ controller, requireAuth, requirePatient }: DoctorsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const patientOnly = [noStore, requireAuth, requirePatient];
  const router = Router();
  router.get('/api/doctors', readLimit, ...patientOnly, controller.page);
  router.get('/api/doctors/:id/availability', readLimit, ...patientOnly, controller.availability);
  return router;
}
