import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  fieldErrorExample,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import type { VisitRecordsController } from './visit-records.controller.js';
import { visitRecordConflicts, visitRecordRules } from './visit-records.messages.js';
import { MAX_ADDENDA, MAX_NOTE_VERSIONS } from '../../database/schema/visit-records.js';
import {
  addendumInput,
  carePlanSchema,
  EDIT_WINDOW_HOURS,
  noteHistorySchema,
  updateClinicalNoteSchema,
  visitRecordSchema,
} from './visit-records.model.js';

const path = '/api/appointments/{id}/record';
const carePlanPath = '/api/patient/care-plan';

const auditNote =
  'Each read of a note is recorded in the audit log as `clinical_note.read`, each save as `clinical_note.created` or `clinical_note.updated` with the version number, each addendum as `clinical_note.addendum_created` and each history read as `clinical_note.history_read`, with only the appointment, never the text.';

const readAccess =
  'Open to the doctor who saw the patient at the appointment and to another doctor who has with the patient a confirmed or completed appointment that started at most 30 days ago, the same rule as the exam results without requiring the exam assessment type; for everyone else, it responds as nonexistent.';

documentOperation({
  method: 'get',
  path,
  operationId: 'getVisitRecord',
  tag: tags.doctor.name,
  summary: 'View the record of an appointment',
  description: `Record of the visit: complete clinical note (complaint, findings and plan, which are private, and the instructions to the patient), requested exams and suggested follow-up, each with the status computed from the linked booking. The note comes in its current version, with \`edited\` true when it was edited, and the addenda come in the order they were saved. ${readAccess} \`canEdit\` is only true for the doctor who saw the patient, up to ${EDIT_WINDOW_HOURS} hours after completion; \`canAddend\`, for that doctor, after that window. ${auditNote} Limit: 120 requests per minute per IP.`,
  params: idParams,
  success: { status: 200, description: 'Appointment record.', schema: visitRecordSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'patch',
  path: `${path}/note`,
  operationId: 'updateClinicalNote',
  tag: tags.doctor.name,
  summary: 'Edit the note of an appointment',
  description: `Creates the note of a completed appointment or saves a new version of it; the previous version is never overwritten and stays in the history, with author and date. Sending the same texts and codes as the current version does not create a version. Only the doctor who saw the patient can edit, up to ${EDIT_WINDOW_HOURS} hours after completion; after that, or if the appointment was not completed, the response is \`NOTE_LOCKED\` and nothing changes (after the window, use an addendum). The note has at most ${MAX_NOTE_VERSIONS} versions (\`NOTE_VERSION_LIMIT\`). An omitted field stays as is and empty text clears the field, but the note must keep at least one field. The language of the text is detected on save for translation on read. In \`diagnoses\`, up to 3 ICD-10 codes (hypothesis or confirmed) replace those of the current version; each code with \`addToProblems\` (default) is added to the patient problem list, without duplicating an active problem with the same code. Exam requests and follow-up do not change here. It responds with the updated record; for other doctors, it responds as nonexistent. ${auditNote} Limit: 60 requests per minute per IP.`,
  params: idParams,
  body: updateClinicalNoteSchema,
  success: { status: 200, description: 'Note saved.', schema: visitRecordSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(visitRecordConflicts.noteLocked, visitRecordConflicts.versionLimit),
    422: errorResponse(
      'The note would be left with no fields (`NOTE_REQUIRED`) or an ICD-10 code does not exist (`ICD_CODE_UNAVAILABLE`).',
      fieldErrorExample(visitRecordRules.noteRequired),
    ),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/history`,
  operationId: 'getClinicalNoteHistory',
  tag: tags.doctor.name,
  summary: 'View the note history',
  description: `All versions of the note of an appointment, from newest to oldest, each with author, date and the complete texts, and the addenda with author and date. Free-text fields come translated into the requested language. ${readAccess} ${auditNote} Limit: 120 requests per minute per IP.`,
  params: idParams,
  success: { status: 200, description: 'Note history.', schema: noteHistorySchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'post',
  path: `${path}/addenda`,
  operationId: 'addClinicalNoteAddendum',
  tag: tags.doctor.name,
  summary: 'Add an addendum to the note',
  description: `Stores an immutable addendum (author, date and text) to the note of a completed appointment. Only the doctor who saw the patient can add one, and only after the ${EDIT_WINDOW_HOURS}-hour editing window has ended (or earlier, if the note has already reached ${MAX_NOTE_VERSIONS} versions), with no final deadline; without a recorded note, before that, or if the appointment was not completed, the response is \`ADDENDUM_LOCKED\`. At most ${MAX_ADDENDA} addenda per appointment (\`ADDENDUM_LIMIT\`). The language of the text is detected on save for translation on read. It responds with the updated record; for other doctors, it responds as nonexistent. ${auditNote} Limit: 60 requests per minute per IP.`,
  params: idParams,
  body: addendumInput,
  success: { status: 201, description: 'Addendum saved.', schema: visitRecordSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(visitRecordConflicts.addendumLocked, visitRecordConflicts.addendumLimit),
  },
});

documentOperation({
  method: 'get',
  path: carePlanPath,
  operationId: 'getPatientCarePlan',
  tag: tags.patient.name,
  summary: 'View the pending care',
  description:
    'Exams requested by doctors and suggested follow-ups that the signed-in patient has not booked yet, with the exam type or specialty, the doctor, the deadline and the note. A request returns to the list when the booking that fulfilled it is cancelled, expires or is a no-show. Exam requests or specialties deactivated in the catalog do not appear. It never includes the clinical note. Send `id` as `examRequestId` in `POST /api/exam-bookings` or as `followUpId` in `POST /api/appointments`. Up to 50 items of each kind. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Pending care.', schema: carePlanSchema },
  errors: { 403: forbiddenResponse },
});

interface VisitRecordsRouterDeps {
  controller: VisitRecordsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createVisitRecordsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: VisitRecordsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const router = Router();
  router.get('/api/appointments/:id/record', readLimit, ...guarded(requireAuth, requireDoctor), controller.record);
  router.patch('/api/appointments/:id/record/note', writeLimit, ...guarded(requireAuth, requireDoctor), controller.updateNote);
  router.get('/api/appointments/:id/record/history', readLimit, ...guarded(requireAuth, requireDoctor), controller.history);
  router.post('/api/appointments/:id/record/addenda', writeLimit, ...guarded(requireAuth, requireDoctor), controller.addAddendum);
  router.get(carePlanPath, readLimit, ...guarded(requireAuth, requirePatient), controller.carePlan);
  return router;
}
