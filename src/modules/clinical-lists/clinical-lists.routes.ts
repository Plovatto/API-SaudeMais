import { Router, type RequestHandler } from 'express';
import type { ResponseConfig } from '@asteasolutions/zod-to-openapi';
import type { z } from 'zod';
import {
  conflictResponse,
  errorResponse,
  fieldErrorExample,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation, type OperationDoc } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import { noCareLink } from '../patient-chart/patient-chart.messages.js';
import { CARE_LINK_DAYS } from '../patient-chart/patient-chart.model.js';
import type { ClinicalListsController } from './clinical-lists.controller.js';
import { clinicalListConflicts, clinicalListRules, entryNotFound } from './clinical-lists.messages.js';
import {
  allergyInput,
  allergyListQuery,
  allergyPageSchema,
  allergySchema,
  allergyStatusInput,
  allergyStatusSchema,
  allergyUpdate,
  clinicalSummarySchema,
  entryParams,
  LIST_PAGE_SIZE,
  medicationInput,
  medicationListQuery,
  medicationPageSchema,
  medicationSchema,
  medicationUpdate,
  patientHealthSchema,
  problemInput,
  problemListQuery,
  problemPageSchema,
  problemSchema,
  problemUpdate,
  SUMMARY_LIMIT,
} from './clinical-lists.model.js';

const doctorBase = '/api/doctor/patients/{patientId}';
const patientBase = '/api/patient/health';

const careLink = `Requires the signed-in doctor to have, with the patient, an appointment request awaiting confirmation that has not started yet, or a confirmed or completed appointment that started at most ${CARE_LINK_DAYS} days ago (the same rule as \`GET ${doctorBase}/summary\`); without this link, including for a nonexistent patient, the response is 403 \`${noCareLink.code}\`.`;
const readAudit = 'Each read is audited as `patient_chart.read`, with only the patient and the part read.';
const writeAudit = 'Each write is audited with the record and the patient, never with the content.';
const removalNote =
  'Removal corrects a record made by mistake: it disappears from reads, but is still kept with who removed it and when, and appears in the patient data export.';
const readLimit = 'Limit: 120 requests per minute per IP.';
const writeLimit = 'Limit: 60 requests per minute per IP.';

const doctorForbidden = errorResponse(
  `Missing the doctor role (\`FORBIDDEN\`) or no care link with the patient (\`${noCareLink.code}\`).`,
  noCareLink,
);
const missing = notFoundResponse(entryNotFound);
const futureDate = errorResponse(
  'Date after today (`DATE_IN_FUTURE`), end before start (`DATE_ORDER`) or an end date on a record that is still open (`END_DATE_WITHOUT_CLOSE`).',
  fieldErrorExample(clinicalListRules.futureDate),
);

type Errors = OperationDoc['errors'];

interface Doc {
  method: OperationDoc['method'];
  path: string;
  operationId: string;
  summary: string;
  description: string;
  body?: z.ZodType;
  query?: z.ZodObject;
  success: OperationDoc['success'];
  errors?: Errors;
}

const documentDoctor = ({ path, errors, description, ...doc }: Doc, write = true) =>
  documentOperation({
    ...doc,
    path: `${doctorBase}${path}`,
    tag: tags.doctor.name,
    params: path.includes('{id}') ? entryParams : patientParams,
    description: `${description} ${careLink} ${write ? writeAudit : readAudit} ${write ? writeLimit : readLimit}`,
    errors: { 403: doctorForbidden, ...errors },
  });

const documentPatient = ({ path, errors, description, ...doc }: Doc) =>
  documentOperation({
    ...doc,
    path: `${patientBase}${path}`,
    tag: tags.patient.name,
    ...(path.includes('{id}') && { params: idParams }),
    description: `${description} ${doc.method === 'get' ? readLimit : `${writeAudit} ${writeLimit}`}`,
    errors: { 403: forbiddenResponse, ...errors },
  });

const created = (description: string, schema: z.ZodType) => ({ status: 201 as const, description, schema });
const ok = (description: string, schema: z.ZodType) => ({ status: 200 as const, description, schema });
const removed = { status: 204 as const, description: 'Record removed.' };
const notFoundOnly: Record<404, ResponseConfig> = { 404: missing };
const ownReportErrors = { 404: missing, 409: conflictResponse(clinicalListConflicts.alreadyConfirmed) };

documentDoctor(
  {
    method: 'get',
    path: '/clinical-summary',
    operationId: 'getClinicalSummary',
    summary: 'View a patient clinical summary',
    description: `Chart problem list: allergy status and allergies (severe ones first), active problems with hypotheses separated from confirmed ones, medications in use, pending items (requested exams without a result yet and suggested follow-ups not booked, with how overdue they are) and the latest completed appointment with its progress note. Up to ${SUMMARY_LIMIT} items per list. Requests, follow-ups and progress notes from other doctors follow the rule of \`GET /api/appointments/{id}/record\`: they only appear to someone who saw the patient in the last 30 days; without that permission, the progress note is null with \`noteHidden\`. Each progress note shown is audited as \`clinical_note.read\`.`,
    success: ok('Clinical summary.', clinicalSummarySchema),
  },
  false,
);

documentDoctor(
  {
    method: 'get',
    path: '/allergies',
    operationId: 'listPatientAllergies',
    summary: 'List a patient allergies',
    description: `Allergies recorded by doctors or reported by the patient, severe ones first. Up to ${LIST_PAGE_SIZE} per page.`,
    query: allergyListQuery,
    success: ok('Page of allergies.', allergyPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/allergies',
  operationId: 'createPatientAllergy',
  summary: 'Record an allergy',
  description:
    'Records an allergy confirmed by the signed-in doctor. If the patient was marked as "denies allergies", the mark is removed. The same substance cannot be in the list twice, ignoring case.',
  body: allergyInput,
  success: created('Allergy recorded.', allergySchema),
  errors: { 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentDoctor({
  method: 'patch',
  path: '/allergies/{id}',
  operationId: 'updatePatientAllergy',
  summary: 'Change an allergy',
  description: 'Changes the fields sent on a patient allergy, including a patient self-report.',
  body: allergyUpdate,
  success: ok('Allergy updated.', allergySchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentDoctor({
  method: 'post',
  path: '/allergies/{id}/confirm',
  operationId: 'confirmPatientAllergy',
  summary: 'Confirm an allergy reported by the patient',
  description: 'Marks a patient self-report as confirmed by the signed-in doctor. An already confirmed record stays as it is.',
  success: ok('Allergy confirmed.', allergySchema),
  errors: notFoundOnly,
});

documentDoctor({
  method: 'delete',
  path: '/allergies/{id}',
  operationId: 'removePatientAllergy',
  summary: 'Remove an allergy recorded by mistake',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

documentDoctor({
  method: 'put',
  path: '/allergy-status',
  operationId: 'setPatientAllergyStatus',
  summary: 'Mark whether the patient denies allergies',
  description:
    'Records that the patient denies allergies (`no_known_allergies`) or goes back to not informed (`unknown`). Denying allergies only applies with no allergies in the list.',
  body: allergyStatusInput,
  success: ok('Allergy status.', allergyStatusSchema),
  errors: { 409: conflictResponse(clinicalListConflicts.allergiesRecorded) },
});

documentDoctor(
  {
    method: 'get',
    path: '/problems',
    operationId: 'listPatientProblems',
    summary: 'List a patient problems',
    description: `Problems and hypotheses with the ICD-10 code, active ones first. Up to ${LIST_PAGE_SIZE} per page.`,
    query: problemListQuery,
    success: ok('Page of problems.', problemPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/problems',
  operationId: 'createPatientProblem',
  summary: 'Record a problem',
  description:
    'Records an active problem with an ICD-10 code from `GET /api/icd-codes`, as a hypothesis or confirmed. The same code cannot be active twice. The patient only sees confirmed problems.',
  body: problemInput,
  success: created('Problem recorded.', problemSchema),
  errors: {
    409: conflictResponse(clinicalListConflicts.duplicateProblem),
    422: errorResponse(
      'Nonexistent ICD-10 code (`ICD_CODE_UNAVAILABLE`), origin appointment of another patient or doctor (`ORIGIN_APPOINTMENT_UNAVAILABLE`) or date after today (`DATE_IN_FUTURE`).',
      fieldErrorExample(clinicalListRules.icdUnavailable),
    ),
  },
});

documentDoctor({
  method: 'patch',
  path: '/problems/{id}',
  operationId: 'updatePatientProblem',
  summary: 'Change or resolve a problem',
  description:
    'Changes the verification, the onset or the status. Resolving stores `resolvedOn` (today if not sent); reactivating clears the date and fails if the same code is already active.',
  body: problemUpdate,
  success: ok('Problem updated.', problemSchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.duplicateProblem), 422: futureDate },
});

documentDoctor({
  method: 'delete',
  path: '/problems/{id}',
  operationId: 'removePatientProblem',
  summary: 'Remove a problem recorded by mistake',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

documentDoctor(
  {
    method: 'get',
    path: '/medications',
    operationId: 'listPatientMedications',
    summary: 'List a patient medications',
    description: `Medications in use and stopped, those in use first. Up to ${LIST_PAGE_SIZE} per page.`,
    query: medicationListQuery,
    success: ok('Page of medications.', medicationPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/medications',
  operationId: 'createPatientMedication',
  summary: 'Record a medication in use',
  description: 'Records a medication in use confirmed by the signed-in doctor.',
  body: medicationInput,
  success: created('Medication recorded.', medicationSchema),
  errors: { 422: futureDate },
});

documentDoctor({
  method: 'patch',
  path: '/medications/{id}',
  operationId: 'updatePatientMedication',
  summary: 'Change or stop a medication',
  description: 'Changes the fields sent. Stopping stores `stoppedOn` (today if not sent); resuming use clears the date.',
  body: medicationUpdate,
  success: ok('Medication updated.', medicationSchema),
  errors: { 404: missing, 422: futureDate },
});

documentDoctor({
  method: 'post',
  path: '/medications/{id}/confirm',
  operationId: 'confirmPatientMedication',
  summary: 'Confirm a medication reported by the patient',
  description: 'Marks a patient self-report as confirmed by the signed-in doctor. An already confirmed record stays as it is.',
  success: ok('Medication confirmed.', medicationSchema),
  errors: notFoundOnly,
});

documentDoctor({
  method: 'delete',
  path: '/medications/{id}',
  operationId: 'removePatientMedication',
  summary: 'Remove a medication recorded by mistake',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

const ownReport =
  'Only applies to the patient own reports not yet confirmed by a doctor; after confirmation the response is `ENTRY_CONFIRMED`. Records by doctors and by other patients respond as nonexistent.';

documentPatient({
  method: 'get',
  path: '',
  operationId: 'getMyHealth',
  summary: 'View my health',
  description: `Allergy status and allergies (confirmed and reported by the patient, with \`source\` and \`confirmedBy\`), active problems confirmed by doctors (never the hypotheses) and medications in use. Up to ${SUMMARY_LIMIT} items per list.`,
  success: ok('My health.', patientHealthSchema),
});

documentPatient({
  method: 'post',
  path: '/allergies',
  operationId: 'reportMyAllergy',
  summary: 'Report an allergy',
  description: 'Records an allergy reported by the patient, which stays as a self-report until a doctor confirms it. Removes the "I have no allergies" mark.',
  body: allergyInput,
  success: created('Allergy reported.', allergySchema),
  errors: { 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentPatient({
  method: 'patch',
  path: '/allergies/{id}',
  operationId: 'updateMyAllergy',
  summary: 'Change a reported allergy',
  description: `Changes the fields sent. ${ownReport}`,
  body: allergyUpdate,
  success: ok('Allergy updated.', allergySchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.alreadyConfirmed, clinicalListConflicts.duplicateAllergy) },
});

documentPatient({
  method: 'delete',
  path: '/allergies/{id}',
  operationId: 'removeMyAllergy',
  summary: 'Remove a reported allergy',
  description: `${removalNote} ${ownReport}`,
  success: removed,
  errors: ownReportErrors,
});

documentPatient({
  method: 'put',
  path: '/allergy-status',
  operationId: 'setMyAllergyStatus',
  summary: 'Report that I have no allergies',
  description:
    'Records that the patient denies allergies (`no_known_allergies`) or goes back to not informed (`unknown`). Denying allergies only applies with no allergies in the list.',
  body: allergyStatusInput,
  success: ok('Allergy status.', allergyStatusSchema),
  errors: { 409: conflictResponse(clinicalListConflicts.allergiesRecorded) },
});

documentPatient({
  method: 'post',
  path: '/medications',
  operationId: 'reportMyMedication',
  summary: 'Report a medication in use',
  description: 'Records a medication reported by the patient, which stays as a self-report until a doctor confirms it.',
  body: medicationInput,
  success: created('Medication reported.', medicationSchema),
  errors: { 422: futureDate },
});

documentPatient({
  method: 'patch',
  path: '/medications/{id}',
  operationId: 'updateMyMedication',
  summary: 'Change a reported medication',
  description: `Changes the fields sent, including stopping it. ${ownReport}`,
  body: medicationUpdate,
  success: ok('Medication updated.', medicationSchema),
  errors: { ...ownReportErrors, 422: futureDate },
});

documentPatient({
  method: 'delete',
  path: '/medications/{id}',
  operationId: 'removeMyMedication',
  summary: 'Remove a reported medication',
  description: `${removalNote} ${ownReport}`,
  success: removed,
  errors: ownReportErrors,
});

interface ClinicalListsRouterDeps {
  controller: ClinicalListsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createClinicalListsRouter({
  controller: { doctor, patient },
  requireAuth,
  requirePatient,
  requireDoctor,
}: ClinicalListsRouterDeps): Router {
  const reads = [limitRequests(120), noStore, requireAuth];
  const writes = [limitRequests(60), noStore, requireAuth];
  const asDoctor = (limits: RequestHandler[]) => [...limits, requireDoctor];
  const asPatient = (limits: RequestHandler[]) => [...limits, requirePatient];
  const base = '/api/doctor/patients/:patientId';
  const own = '/api/patient/health';
  const router = Router();
  router.get(`${base}/clinical-summary`, ...asDoctor(reads), doctor.summary);
  router.get(`${base}/allergies`, ...asDoctor(reads), doctor.allergies);
  router.post(`${base}/allergies`, ...asDoctor(writes), doctor.addAllergy);
  router.patch(`${base}/allergies/:id`, ...asDoctor(writes), doctor.updateAllergy);
  router.post(`${base}/allergies/:id/confirm`, ...asDoctor(writes), doctor.confirmAllergy);
  router.delete(`${base}/allergies/:id`, ...asDoctor(writes), doctor.removeAllergy);
  router.put(`${base}/allergy-status`, ...asDoctor(writes), doctor.allergyStatus);
  router.get(`${base}/problems`, ...asDoctor(reads), doctor.problems);
  router.post(`${base}/problems`, ...asDoctor(writes), doctor.addProblem);
  router.patch(`${base}/problems/:id`, ...asDoctor(writes), doctor.updateProblem);
  router.delete(`${base}/problems/:id`, ...asDoctor(writes), doctor.removeProblem);
  router.get(`${base}/medications`, ...asDoctor(reads), doctor.medications);
  router.post(`${base}/medications`, ...asDoctor(writes), doctor.addMedication);
  router.patch(`${base}/medications/:id`, ...asDoctor(writes), doctor.updateMedication);
  router.post(`${base}/medications/:id/confirm`, ...asDoctor(writes), doctor.confirmMedication);
  router.delete(`${base}/medications/:id`, ...asDoctor(writes), doctor.removeMedication);
  router.get(own, ...asPatient(reads), patient.health);
  router.post(`${own}/allergies`, ...asPatient(writes), patient.addAllergy);
  router.patch(`${own}/allergies/:id`, ...asPatient(writes), patient.updateAllergy);
  router.delete(`${own}/allergies/:id`, ...asPatient(writes), patient.removeAllergy);
  router.put(`${own}/allergy-status`, ...asPatient(writes), patient.allergyStatus);
  router.post(`${own}/medications`, ...asPatient(writes), patient.addMedication);
  router.patch(`${own}/medications/:id`, ...asPatient(writes), patient.updateMedication);
  router.delete(`${own}/medications/:id`, ...asPatient(writes), patient.removeMedication);
  return router;
}
