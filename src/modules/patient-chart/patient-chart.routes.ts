import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import type { PatientChartController } from './patient-chart.controller.js';
import { noCareLink } from './patient-chart.messages.js';
import {
  CARE_LINK_DAYS,
  CHART_PAGE,
  chartExamPageSchema,
  encounterPageSchema,
  encountersQuery,
  examsQuery,
  patientSummarySchema,
} from './patient-chart.model.js';

const path = '/api/doctor/patients/{patientId}';
const careLink = `Requires the signed-in doctor to have with the patient an appointment request awaiting confirmation that has not started yet, or a confirmed or completed appointment that started at most ${CARE_LINK_DAYS} days ago (or that has yet to start); without this link, including for a nonexistent patient, the response is 403 \`${noCareLink.code}\`, without revealing whether the patient exists. Each read is recorded in the audit log as \`patient_chart.read\`, with only the patient and the part read, never health data. Limit: 120 requests per minute per IP.`;
const errors = {
  403: errorResponse(
    `Not a doctor (\`FORBIDDEN\`) or no care link with the patient (\`${noCareLink.code}\`).`,
    noCareLink,
  ),
};

documentOperation({
  method: 'get',
  path: `${path}/summary`,
  operationId: 'getDoctorPatientSummary',
  tag: tags.doctor.name,
  summary: 'View a patient summary',
  description: `Chart header of patient \`patientId\`: name, age, phone and e-mail, the totals of completed appointments, no-shows and upcoming appointments at the clinic, the most recent blood pressure and weight, and the measurement series for the trend charts. ${careLink}`,
  params: patientParams,
  success: { status: 200, description: 'Patient summary.', schema: patientSummarySchema },
  errors,
});

const pagination = `Pagination is cursor-based and stays stable even with new records: send the \`nextCursor\` of the previous response in \`cursor\` until it comes back null; a tampered cursor responds 400. Up to ${CHART_PAGE} items per response.`;
const recordRule =
  'Notes, exam requests and follow-ups from other doctors only appear to those who saw the patient in the last 30 days (the same rule as `GET /api/appointments/{id}/record`); those of the doctor themself always appear. Free-text fields come translated into the requested language.';

documentOperation({
  method: 'get',
  path: `${path}/encounters`,
  operationId: 'listDoctorPatientEncounters',
  tag: tags.doctor.name,
  summary: 'List the encounters of a patient',
  description: `History of patient \`patientId\` grouped by encounter, from newest to oldest: one item per appointment with any doctor of the clinic (date, type, specialty, doctor and status) with what was recorded at it (SOAP note, requested exams with the status of each, suggested follow-up, measurements and, on appointments of the signed-in doctor, the issued documents, without the content) and one item per booked exam, with the arrival of the result (without the values). ${recordRule} An appointment with another doctor without this link comes with \`restricted\` and without the records. Each note shown is recorded in the audit log as \`clinical_note.read\`. Cancellation details only appear on appointments of the signed-in doctor. \`filter\` parameter: all, only the appointments with the signed-in doctor or only those in that doctor's specialties. ${pagination} ${careLink}`,
  params: patientParams,
  query: encountersQuery,
  success: { status: 200, description: 'Page of encounters.', schema: encounterPageSchema },
  errors,
});

documentOperation({
  method: 'get',
  path: `${path}/exams`,
  operationId: 'listDoctorPatientExams',
  tag: tags.doctor.name,
  summary: 'List the exams of a patient',
  description: `Exams of patient \`patientId\`, from newest to oldest: each exam request with its stage (open, booked or with a result), the doctor and appointment that requested it, the booked exam that fulfills it and the arrival of the result, plus the booked exams without a request. Cancelled exams without a request are left out. The result values follow the rule of \`GET /api/doctor/patients/{patientId}/exam-results\`. ${recordRule} \`status\` parameter filters by stage. ${pagination} ${careLink}`,
  params: patientParams,
  query: examsQuery,
  success: { status: 200, description: 'Page of exams.', schema: chartExamPageSchema },
  errors,
});

interface PatientChartRouterDeps {
  controller: PatientChartController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createPatientChartRouter({ controller, requireAuth, requireDoctor }: PatientChartRouterDeps): Router {
  const readLimit = limitRequests(120);
  const router = Router();
  const base = '/api/doctor/patients/:patientId';
  router.get(`${base}/summary`, readLimit, ...guarded(requireAuth, requireDoctor), controller.summary);
  router.get(`${base}/encounters`, readLimit, ...guarded(requireAuth, requireDoctor), controller.encounters);
  router.get(`${base}/exams`, readLimit, ...guarded(requireAuth, requireDoctor), controller.exams);
  return router;
}
