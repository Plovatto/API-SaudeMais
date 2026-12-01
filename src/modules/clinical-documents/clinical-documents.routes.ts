import { Router, type RequestHandler } from 'express';
import { conflictResponse, errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { DAY } from '../../lib/time.js';
import { noStore } from '../../middleware/auth.js';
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

const asWritten =
  'Os textos do médico ficam exatamente como foram escritos, sem tradução automática; só os rótulos do PDF seguem o idioma da requisição.';

const pdfFile = {
  mediaTypes: ['application/pdf'] as ['application/pdf'],
  disposition:
    'Sempre `attachment`, com o nome `<tipo>-<código>.pdf`: `receita`, `atestado` ou `declaracao` (em inglês, `prescription`, `certificate` ou `declaration`).',
  example: 'attachment; filename=receita-DOC-7F3K2Q.pdf',
};

const pdfContents =
  'O PDF traz o cabeçalho da unidade, o médico com conselho, registro e UF, o nome do paciente, o conteúdo do documento, a data de emissão e o código de verificação com o endereço público de conferência. Documento com assinatura digital válida sai com o selo da assinatura (titular, certificado, AC emissora e horário, em ambiente de demonstração); sem ela, com o aviso de que não há assinatura digital ICP-Brasil. Receitas de antimicrobiano e de controle especial saem em duas vias, com a validade. O CID do atestado só aparece quando o paciente autorizou. Documento revogado sai com o aviso de revogação e o motivo.';

documentOperation({
  method: 'post',
  path: doctorAppointmentPath,
  operationId: 'issueClinicalDocument',
  tag: tags.doctor.name,
  summary: 'Emitir um documento da consulta',
  description: `Emite uma receita (\`prescription\`), um atestado (\`certificate\`) ou uma declaração de comparecimento (\`attendance_declaration\`) para a consulta \`id\`. Só o médico que atende a consulta emite, e só com a consulta confirmada que já começou ou concluída (\`INVALID_STATE\`). Cada consulta aceita até ${MAX_DOCUMENTS_PER_APPOINTMENT} documentos (\`DOCUMENT_LIMIT\`). O atestado começa no dia da consulta ou em até 30 dias e só grava o CID com \`includeCid\`, que registra a autorização do paciente. Na declaração, sem \`startsAt\` e \`endsAt\` vale o horário da consulta; com eles, os dois precisam cair no dia da consulta. Cada documento ganha um código de verificação único \`DOC-XXXXXX\`, fica na auditoria como \`clinical_document.issued\` (sem o conteúdo) e, depois do commit, o paciente recebe a notificação \`document_issued\`. ${asWritten} Emissões simultâneas na mesma consulta são feitas uma de cada vez. Para outros médicos, a consulta responde como inexistente. Limite: 60 requisições por minuto por IP.`,
  params: idParams,
  body: issueDocumentSchema,
  success: { status: 201, description: 'Documento emitido.', schema: clinicalDocumentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: errorResponse(
      'A consulta não está confirmada e iniciada nem concluída (`INVALID_STATE`) ou já tem o máximo de documentos (`DOCUMENT_LIMIT`).',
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
  summary: 'Listar os documentos da consulta',
  description:
    'Documentos emitidos na consulta `id`, do mais recente para o mais antigo, com o conteúdo, o código de verificação e a revogação, se houver. Só o médico que atende a consulta lista; para os demais, responde como inexistente. Limite: 120 requisições por minuto por IP.',
  params: idParams,
  query: doctorDocumentsQuery,
  success: { status: 200, description: 'Página de documentos da consulta.', schema: clinicalDocumentPageSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(appointmentNotFound) },
});

documentOperation({
  method: 'post',
  path: `${doctorPath}/{id}/revoke`,
  operationId: 'revokeClinicalDocument',
  tag: tags.doctor.name,
  summary: 'Revogar um documento',
  description:
    'Revoga um documento emitido pelo médico logado, com o motivo escrito por ele. Documentos não são editados nem apagados: para corrigir, revogue e emita outro. A revogação vale uma vez só (`ALREADY_REVOKED`), aparece para o paciente e na verificação pública e fica na auditoria como `clinical_document.revoked`. Documento de outro médico responde como inexistente. Limite: 30 requisições por minuto por IP.',
  params: idParams,
  body: revokeDocumentSchema,
  success: { status: 200, description: 'Documento revogado.', schema: clinicalDocumentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(documentNotFound),
    409: errorResponse('O documento já foi revogado (`ALREADY_REVOKED`).', {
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
  summary: 'Baixar um documento emitido em PDF',
  description: `Gera o PDF de um documento emitido pelo médico logado. ${pdfContents} ${asWritten} Cada PDF gerado fica na auditoria como \`clinical_document.read\`. Documento de outro médico responde como inexistente. Limite: 20 PDFs por minuto por IP.`,
  params: idParams,
  success: { status: 200, description: 'Documento em PDF.', file: pdfFile },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(documentNotFound) },
});

documentOperation({
  method: 'get',
  path: patientPath,
  operationId: 'listPatientClinicalDocuments',
  tag: tags.patient.name,
  summary: 'Listar os documentos médicos',
  description:
    'Receitas, atestados e declarações emitidos para o paciente logado, do mais recente para o mais antigo, com o médico, a consulta, a revogação, se houver, e a situação da assinatura digital. Receita de controle especial ainda sem assinatura vem sem os medicamentos e sem o endereço (`items` vazio) até ser assinada. Com `bookingId`, só os da consulta. Limite: 120 requisições por minuto por IP.',
  query: patientDocumentsQuery,
  success: { status: 200, description: 'Página de documentos do paciente.', schema: clinicalDocumentPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: `${patientPath}/{id}/pdf`,
  operationId: 'downloadPatientClinicalDocumentPdf',
  tag: tags.patient.name,
  summary: 'Baixar um documento médico em PDF',
  description: `Gera o PDF de um documento emitido para o paciente logado. ${pdfContents} ${asWritten} Cada PDF gerado fica na auditoria como \`clinical_document.read\`. Receita de controle especial só sai depois de assinada digitalmente, com a assinatura gravada e o conteúdo intacto (\`SIGNATURE_PENDING\`). Documento de outra pessoa responde como inexistente. Limite: 20 PDFs por minuto por IP.`,
  params: idParams,
  success: { status: 200, description: 'Documento em PDF.', file: pdfFile },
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
  summary: 'Conferir um documento pelo código',
  description:
    'Confere o código de verificação impresso em uma receita, atestado ou declaração. Não exige login e responde só se o documento é válido ou foi revogado, o tipo, o dia da emissão, o médico com conselho, registro e UF, o CPF do paciente mascarado e a assinatura digital: a API recalcula o resumo SHA-256 do documento e confere a assinatura e o certificado da AC a cada consulta, então qualquer alteração aparece como `invalid` com `intact` falso. Nunca traz o nome, o CPF completo nem outros dados do paciente, nem o conteúdo. Código inexistente responde 404. O código aceita letras minúsculas. Limite: 10 consultas por minuto e 100 por dia por IP.',
  auth: publicSecurity,
  params: codeParams,
  success: { status: 200, description: 'Situação do documento.', schema: documentVerificationSchema },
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
  const doctor = [noStore, requireAuth, requireDoctor];
  const patient = [noStore, requireAuth, requirePatient];
  const router = Router();
  router.post(doctorAppointmentRoute, issueLimit, ...doctor, controller.issue);
  router.get(doctorAppointmentRoute, readLimit, ...doctor, controller.appointmentDocuments);
  router.post(`${doctorPath}/:id/revoke`, revokeLimit, ...doctor, controller.revoke);
  router.get(`${doctorPath}/:id/pdf`, pdfLimit, ...doctor, controller.doctorPdf);
  router.get(patientPath, readLimit, ...patient, controller.patientDocuments);
  router.get(`${patientPath}/:id/pdf`, pdfLimit, ...patient, controller.patientPdf);
  router.get(`${verifyPath}/:code`, noStore, verifyLimit, verifyDailyLimit, controller.verify);
  return router;
}
