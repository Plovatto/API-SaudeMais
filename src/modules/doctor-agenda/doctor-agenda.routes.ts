import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { DoctorAgendaController } from './doctor-agenda.controller.js';
import { doctorAppointmentPageSchema, doctorAppointmentsQuery, doctorHomeSchema } from './doctor-agenda.model.js';

const path = '/api/doctor';
const errors = { 403: forbiddenResponse };

documentOperation({
  method: 'get',
  path: `${path}/home`,
  operationId: 'getDoctorHome',
  tag: tags.doctor.name,
  summary: 'View the doctor home',
  description:
    'The summary of today\'s appointments in the São Paulo time zone, the next 3 requests to confirm, the totals of the schedule tabs and the most recent notice of the doctor profile. Each appointment carries the allowed actions, as in the schedule. The totals and the lists come from a single consistent read. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Doctor home.', schema: doctorHomeSchema },
  errors,
});

documentOperation({
  method: 'get',
  path: `${path}/appointments`,
  operationId: 'listDoctorAppointments',
  tag: tags.doctor.name,
  summary: 'List the doctor schedule',
  description:
    'Appointments of the logged-in doctor on the tab chosen in `tab`, with the patient (name and phone number), the specialty, the unit and the notes. The `all` tab carries all appointments, in any status, in time order, to build the week and the day list. The filters combine: `from` and `to` limit the results to the days of the period, inclusive, in the São Paulo time zone, and `search` looks in the patient name, ignoring accents and letter case. `to` earlier than `from` responds 400. The doctor only sees their own appointments. Each item carries what the doctor can do (`actions`), so the client does not repeat the rules. `counts` carries the totals of the tabs without the `from`, `to` and `search` filters, the same on any tab. Limit: 120 requests per minute per IP.',
  query: doctorAppointmentsQuery,
  success: { status: 200, description: 'Schedule page.', schema: doctorAppointmentPageSchema },
  errors,
});

interface DoctorAgendaRouterDeps {
  controller: DoctorAgendaController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createDoctorAgendaRouter({ controller, requireAuth, requireDoctor }: DoctorAgendaRouterDeps): Router {
  const readLimit = limitRequests(120);
  const router = Router();
  router.get(`${path}/home`, readLimit, ...guarded(requireAuth, requireDoctor), controller.home);
  router.get(`${path}/appointments`, readLimit, ...guarded(requireAuth, requireDoctor), controller.page);
  return router;
}
