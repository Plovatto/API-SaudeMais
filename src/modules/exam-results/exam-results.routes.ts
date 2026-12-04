import { Router, type RequestHandler } from 'express';
import { errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { paginationQuery } from '../../lib/pagination.js';
import { guarded, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { ExamResultsController } from './exam-results.controller.js';
import { noExamReview, resultNotFound } from './exam-results.messages.js';
import {
  bookingParams,
  examResultPageSchema,
  examResultSchema,
  examResultSummaryPageSchema,
  patientParams,
} from './exam-results.model.js';

const patientPath = '/api/patient/exam-results';
const doctorPath = '/api/doctor/patients';
const auditNote =
  'Each result returned is recorded in the audit log as `exam_result.read`, with only the exam and the current version, never the content. Limit: 120 requests per minute per IP.';

documentOperation({
  method: 'get',
  path: patientPath,
  operationId: 'listPatientExamResults',
  tag: tags.patient.name,
  summary: 'List the exam results',
  description: `Exam results of the logged-in patient, from the most recent exam to the oldest, each with the exam type, the dates and a summary of the current version: how many items there are and which are outside the reference (flag other than \`normal\`). An imaging exam comes with a null \`summary\`. For the items, the result report and the previous versions, use \`GET ${patientPath}/{bookingId}\`. ${auditNote}`,
  query: paginationQuery,
  success: { status: 200, description: 'Page of the patient results.', schema: examResultSummaryPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: `${patientPath}/{bookingId}/pdf`,
  operationId: 'downloadPatientExamResultPdf',
  tag: tags.patient.name,
  summary: 'Download the result report as PDF',
  description: `Generates the PDF result report of the current version of the exam \`bookingId\` of the logged-in patient: unit, patient name, exam code, dates and the items with value, reference and flag, or the result report of the imaging exam. Labels, dates and numbers follow the request language (\`Accept-Language\`), and so do the item names, text values, references, the result report and the image captions, with a machine translation when they were written in another language. Responds as an attachment (\`Content-Disposition: attachment; filename=report-<code>.pdf\`, or \`laudo-<code>.pdf\` in Portuguese). Another person's exam, an appointment or an exam without a result respond 404. Each report generated is recorded in the audit log as \`exam_result.read\`, as on read. Limit: 20 reports per minute per IP.`,
  params: bookingParams,
  success: {
    status: 200,
    description: 'PDF result report.',
    file: {
      mediaTypes: ['application/pdf'],
      disposition: 'Always `attachment`, named `report-<exam code>.pdf` (in Portuguese, `laudo-<exam code>.pdf`).',
      example: 'attachment; filename=report-EX-7F3K2Q.pdf',
    },
  },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(resultNotFound) },
});

documentOperation({
  method: 'get',
  path: `${patientPath}/{bookingId}`,
  operationId: 'getPatientExamResult',
  tag: tags.patient.name,
  summary: 'Get the result of an exam',
  description: `Result of the exam \`bookingId\` of the logged-in patient: the exam header, the current version (the one with the highest number) with the items and the flag of each value or the result report, and the previous versions, immutable, also with their content, from newest to oldest. Another person's exam, an appointment or an exam without a result yet respond 404. The administrator has no route to view results. ${auditNote}`,
  params: bookingParams,
  success: { status: 200, description: 'Exam result.', schema: examResultSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(resultNotFound) },
});

documentOperation({
  method: 'get',
  path: `${doctorPath}/{patientId}/exam-results`,
  operationId: 'listDoctorPatientExamResults',
  tag: tags.doctor.name,
  summary: 'List the exam results of a patient',
  description: `Exam results of the patient \`patientId\`, from the most recent exam to the oldest, each with the current version and the previous ones. Requires the logged-in doctor to have with the patient a confirmed or completed exam review appointment (\`exam_review\`) that started at most 30 days ago; without that link, including for a nonexistent patient, the response is 403 \`${noExamReview.code}\`, without revealing whether the patient exists. ${auditNote}`,
  params: patientParams,
  query: paginationQuery,
  success: { status: 200, description: 'Page of the patient results.', schema: examResultPageSchema },
  errors: {
    403: errorResponse(
      `Without a doctor profile (\`FORBIDDEN\`) or without an exam review appointment with the patient in the last 30 days (\`${noExamReview.code}\`).`,
      noExamReview,
    ),
  },
});

interface ExamResultsRouterDeps {
  controller: ExamResultsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createExamResultsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: ExamResultsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const pdfLimit = limitRequests(20);
  const router = Router();
  router.get(patientPath, readLimit, ...guarded(requireAuth, requirePatient), controller.patientResults);
  router.get(`${patientPath}/:bookingId/pdf`, pdfLimit, ...guarded(requireAuth, requirePatient), controller.patientPdf);
  router.get(`${patientPath}/:bookingId`, readLimit, ...guarded(requireAuth, requirePatient), controller.patientResult);
  router.get(
    `${doctorPath}/:patientId/exam-results`,
    readLimit,
    noStore,
    requireAuth,
    requireDoctor,
    controller.doctorResults,
  );
  return router;
}
