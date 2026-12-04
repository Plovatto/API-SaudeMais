import { Router, type RequestHandler } from 'express';
import { DOCUMENT_CODE_PREFIX } from '../../database/schema/clinical-documents.js';
import { conflictResponse, errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { isShortPublicCode } from '../../lib/public-code.js';
import { DAY, HOUR } from '../../lib/time.js';
import { guarded, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { appointmentNotFound } from '../appointments/appointments.messages.js';
import type { ClinicalDocumentsController } from './clinical-documents.controller.js';
import { documentConflicts, documentNotFound } from './clinical-documents.messages.js';
import {
  clinicalDocumentPageSchema,
  clinicalDocumentSchema,
  codeParams,
  doctorDocumentsQuery,
  documentVerificationSchema,
  issueDocumentSchema,
  MAX_DOCUMENTS_PER_APPOINTMENT,
  patientDocumentsQuery,
  revokeDocumentSchema,
} from './clinical-documents.model.js';

const doctorAppointmentPath = '/api/doctor/appointments/{id}/documents';
const doctorAppointmentRoute = doctorAppointmentPath.replace('{id}', ':id');
const doctorPath = '/api/doctor/documents';
const patientPath = '/api/patient/documents';
const verifyPath = '/api/documents/verify';
const MAX_FAILED_SHORT_CODE_LOOKUPS = 60;

const asWritten =
  'The document is stored, signed and verified with the doctor texts exactly as they were written. Responses and PDFs show the labels and the free text (medication, dosage, instructions, quantity, notes and revocation reason) in the request language, with a machine translation when the text was written in another language; names, addresses and codes are never translated.';

const pdfFile = {
  mediaTypes: ['application/pdf'] as ['application/pdf'],
  disposition:
    'Always `attachment`, named `<kind>-<code>.pdf`: `prescription`, `certificate` or `declaration` (in Portuguese, `receita`, `atestado` or `declaracao`).',
  example: 'attachment; filename=prescription-DOC-7F3K2Q.pdf',
};

const pdfContents =
  'The PDF has the unit header, the doctor with council, registry number and state, the patient name, the document content, the issue date and the verification code with the public verification address. A document with a valid digital signature comes out with the signature seal (holder, certificate, issuing CA and time, in a demo environment); without it, with a notice that there is no ICP-Brasil digital signature. Antimicrobial and special-control prescriptions come out in two copies, with the validity. The certificate ICD code only appears when the patient authorized it. A revoked document comes out with the revocation notice and the reason.';

documentOperation({
  method: 'post',
  path: doctorAppointmentPath,
  operationId: 'issueClinicalDocument',
  tag: tags.doctor.name,
  summary: 'Issue an appointment document',
  description: `Issues a prescription (\`prescription\`), a certificate (\`certificate\`) or an attendance declaration (\`attendance_declaration\`) for appointment \`id\`. Only the doctor who sees the appointment can issue, and only with a confirmed appointment that has already started or a completed one (\`INVALID_STATE\`). Each appointment accepts up to ${MAX_DOCUMENTS_PER_APPOINTMENT} documents (\`DOCUMENT_LIMIT\`). The certificate starts on the appointment day or within 30 days and only stores the ICD code with \`includeCid\`, which records the patient authorization. For the declaration, without \`startsAt\` and \`endsAt\` the appointment time is used; with them, both must fall on the appointment day. Each document gets a unique verification code \`DOC-\` followed by 10 characters (documents issued before had 6), is audited as \`clinical_document.issued\` (without the content) and, after the commit, the patient receives the \`document_issued\` notification. ${asWritten} Simultaneous issuances on the same appointment are processed one at a time. For other doctors, the appointment responds as nonexistent. Limit: 60 requests per minute per IP.`,
  params: idParams,
  body: issueDocumentSchema,
  success: { status: 201, description: 'Document issued.', schema: clinicalDocumentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: errorResponse(
      'The appointment is not confirmed and started nor completed (`INVALID_STATE`) or already has the maximum number of documents (`DOCUMENT_LIMIT`).',
      {
        message: documentConflicts.notIssuable.message,
        code: documentConflicts.notIssuable.code,
        fields: { _root: documentConflicts.notIssuable.message },
      },
    ),
  },
});

documentOperation({
  method: 'get',
  path: doctorAppointmentPath,
  operationId: 'listAppointmentClinicalDocuments',
  tag: tags.doctor.name,
  summary: 'List the appointment documents',
  description:
    'Documents issued in appointment `id`, newest first, with the content, the verification code and the revocation, if any. Only the doctor who sees the appointment can list; for others, it responds as nonexistent. Limit: 120 requests per minute per IP.',
  params: idParams,
  query: doctorDocumentsQuery,
  success: { status: 200, description: 'Page of appointment documents.', schema: clinicalDocumentPageSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'post',
  path: `${doctorPath}/{id}/revoke`,
  operationId: 'revokeClinicalDocument',
  tag: tags.doctor.name,
  summary: 'Revoke a document',
  description:
    'Revokes a document issued by the signed-in doctor, with the reason written by them. Documents are not edited or deleted: to correct one, revoke it and issue another. Revocation only works once (`ALREADY_REVOKED`), is shown to the patient and in the public verification and is audited as `clinical_document.revoked`. A document from another doctor responds as nonexistent. Limit: 30 requests per minute per IP.',
  params: idParams,
  body: revokeDocumentSchema,
  success: { status: 200, description: 'Document revoked.', schema: clinicalDocumentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(documentNotFound),
    409: errorResponse('The document has already been revoked (`ALREADY_REVOKED`).', {
      message: documentConflicts.revoked.message,
      code: documentConflicts.revoked.code,
      fields: { _root: documentConflicts.revoked.message },
    }),
  },
});

documentOperation({
  method: 'get',
  path: `${doctorPath}/{id}/pdf`,
  operationId: 'downloadDoctorClinicalDocumentPdf',
  tag: tags.doctor.name,
  summary: 'Download an issued document as PDF',
  description: `Generates the PDF of a document issued by the signed-in doctor. ${pdfContents} ${asWritten} Each generated PDF is audited as \`clinical_document.read\`. A document from another doctor responds as nonexistent. Limit: 20 PDFs per minute per IP.`,
  params: idParams,
  success: { status: 200, description: 'Document as PDF.', file: pdfFile },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(documentNotFound) },
});

documentOperation({
  method: 'get',
  path: patientPath,
  operationId: 'listPatientClinicalDocuments',
  tag: tags.patient.name,
  summary: 'List medical documents',
  description:
    'Prescriptions, certificates and declarations issued to the signed-in patient, newest first, with the doctor, the appointment, the revocation, if any, and the digital signature status. A special-control prescription not yet signed comes without the medications and without the address (empty `items`) until it is signed. With `bookingId`, only those of the appointment. Limit: 120 requests per minute per IP.',
  query: patientDocumentsQuery,
  success: { status: 200, description: 'Page of patient documents.', schema: clinicalDocumentPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: `${patientPath}/{id}/pdf`,
  operationId: 'downloadPatientClinicalDocumentPdf',
  tag: tags.patient.name,
  summary: 'Download a medical document as PDF',
  description: `Generates the PDF of a document issued to the signed-in patient. ${pdfContents} ${asWritten} Each generated PDF is audited as \`clinical_document.read\`. A special-control prescription is only released after it is digitally signed, with the signature stored and the content intact (\`SIGNATURE_PENDING\`). A document from another person responds as nonexistent. Limit: 20 PDFs per minute per IP.`,
  params: idParams,
  success: { status: 200, description: 'Document as PDF.', file: pdfFile },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(documentNotFound),
    409: conflictResponse(documentConflicts.signaturePending),
  },
});

documentOperation({
  method: 'get',
  path: `${verifyPath}/{code}`,
  operationId: 'verifyClinicalDocument',
  tag: tags.documents.name,
  summary: 'Verify a document by its code',
  description:
    'Checks the verification code printed on a prescription, certificate or declaration. Requires no login and only answers whether the document is valid or was revoked, the kind, the issue day, the doctor with council, registry number and state, the masked patient CPF and the digital signature: the API recalculates the SHA-256 digest of the document and checks the signature and the CA certificate on every lookup, so any change appears as `invalid` with `intact` false. It never returns the name, the full CPF or other patient data, nor the content. A nonexistent code responds 404. The code accepts lowercase letters. Limit: 10 lookups per minute and 100 per day per IP, and 60 failed lookups per hour across all clients for the 6-character codes of older documents.',
  auth: publicSecurity,
  params: codeParams,
  success: { status: 200, description: 'Document status.', schema: documentVerificationSchema },
  errors: { 404: notFoundResponse(documentNotFound) },
});

interface ClinicalDocumentsRouterDeps {
  controller: ClinicalDocumentsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createClinicalDocumentsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: ClinicalDocumentsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const issueLimit = limitRequests(60);
  const revokeLimit = limitRequests(30);
  const pdfLimit = limitRequests(20);
  const verifyLimit = limitRequests(10);
  const verifyDailyLimit = limitRequests(100, DAY);
  const verifyGuessLimit = limitRequests(MAX_FAILED_SHORT_CODE_LOOKUPS, HOUR, {
    keyGenerator: () => 'verify',
    skipSuccessfulRequests: true,
    skip: ({ params }) => !isShortPublicCode(DOCUMENT_CODE_PREFIX, String(params.code)),
  });
  const doctor = guarded(requireAuth, requireDoctor);
  const patient = guarded(requireAuth, requirePatient);
  const router = Router();
  router.post(doctorAppointmentRoute, issueLimit, ...doctor, controller.issue);
  router.get(doctorAppointmentRoute, readLimit, ...doctor, controller.appointmentDocuments);
  router.post(`${doctorPath}/:id/revoke`, revokeLimit, ...doctor, controller.revoke);
  router.get(`${doctorPath}/:id/pdf`, pdfLimit, ...doctor, controller.doctorPdf);
  router.get(patientPath, readLimit, ...patient, controller.patientDocuments);
  router.get(`${patientPath}/:id/pdf`, pdfLimit, ...patient, controller.patientPdf);
  router.get(`${verifyPath}/:code`, noStore, verifyLimit, verifyDailyLimit, verifyGuessLimit, controller.verify);
  return router;
}
