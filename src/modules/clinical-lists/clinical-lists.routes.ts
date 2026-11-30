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

const careLink = `Exige que o médico logado tenha com o paciente um pedido de consulta a confirmar que ainda não começou ou uma consulta confirmada ou concluída que começou há no máximo ${CARE_LINK_DAYS} dias (a mesma regra de \`GET ${doctorBase}/summary\`); sem esse vínculo, inclusive com um paciente inexistente, a resposta é 403 \`${noCareLink.code}\`.`;
const readAudit = 'Cada leitura fica na auditoria como `patient_chart.read`, só com o paciente e a parte lida.';
const writeAudit = 'Cada gravação fica na auditoria com o registro e o paciente, nunca com o conteúdo.';
const removalNote =
  'A remoção corrige um registro feito por engano: ele sai das leituras, mas continua guardado com quem removeu e quando, e aparece na exportação de dados do paciente.';
const readLimit = 'Limite: 120 requisições por minuto por IP.';
const writeLimit = 'Limite: 60 requisições por minuto por IP.';

const doctorForbidden = errorResponse(
  `Sem o perfil de médico (\`FORBIDDEN\`) ou sem vínculo de atendimento com o paciente (\`${noCareLink.code}\`).`,
  noCareLink,
);
const missing = notFoundResponse(entryNotFound);
const futureDate = errorResponse(
  'Data depois de hoje (`DATE_IN_FUTURE`), fim antes do início (`DATE_ORDER`) ou data de fim num registro ainda aberto (`END_DATE_WITHOUT_CLOSE`).',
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
const removed = { status: 204 as const, description: 'Registro removido.' };
const notFoundOnly: Record<404, ResponseConfig> = { 404: missing };
const ownReportErrors = { 404: missing, 409: conflictResponse(clinicalListConflicts.alreadyConfirmed) };

documentDoctor(
  {
    method: 'get',
    path: '/clinical-summary',
    operationId: 'getClinicalSummary',
    summary: 'Ver o resumo clínico de um paciente',
    description: `Lista de problemas do prontuário: situação de alergias e alergias (as graves primeiro), problemas ativos com as hipóteses separadas dos confirmados, medicamentos em uso, pendências (exames pedidos ainda sem resultado e retornos sugeridos não agendados, com o atraso) e a última consulta concluída com a evolução. Até ${SUMMARY_LIMIT} itens por lista. Pedidos, retornos e evoluções de outros médicos seguem a regra de \`GET /api/appointments/{id}/record\`: só aparecem para quem atendeu o paciente nos últimos 30 dias; sem essa permissão, a evolução vem nula com \`noteHidden\`. Cada evolução mostrada fica na auditoria como \`clinical_note.read\`.`,
    success: ok('Resumo clínico.', clinicalSummarySchema),
  },
  false,
);

documentDoctor(
  {
    method: 'get',
    path: '/allergies',
    operationId: 'listPatientAllergies',
    summary: 'Listar as alergias de um paciente',
    description: `Alergias registradas por médicos ou relatadas pelo paciente, as graves primeiro. Até ${LIST_PAGE_SIZE} por página.`,
    query: allergyListQuery,
    success: ok('Página de alergias.', allergyPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/allergies',
  operationId: 'createPatientAllergy',
  summary: 'Registrar uma alergia',
  description:
    'Registra uma alergia confirmada pelo médico logado. Se o paciente estava marcado como "nega alergias", a marcação sai. A mesma substância não pode estar duas vezes na lista, sem distinguir maiúsculas.',
  body: allergyInput,
  success: created('Alergia registrada.', allergySchema),
  errors: { 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentDoctor({
  method: 'patch',
  path: '/allergies/{id}',
  operationId: 'updatePatientAllergy',
  summary: 'Mudar uma alergia',
  description: 'Muda os campos enviados de uma alergia do paciente, inclusive de um relato do paciente.',
  body: allergyUpdate,
  success: ok('Alergia atualizada.', allergySchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentDoctor({
  method: 'post',
  path: '/allergies/{id}/confirm',
  operationId: 'confirmPatientAllergy',
  summary: 'Confirmar uma alergia relatada pelo paciente',
  description: 'Marca um relato do paciente como confirmado pelo médico logado. Registro já confirmado fica como está.',
  success: ok('Alergia confirmada.', allergySchema),
  errors: notFoundOnly,
});

documentDoctor({
  method: 'delete',
  path: '/allergies/{id}',
  operationId: 'removePatientAllergy',
  summary: 'Remover uma alergia registrada por engano',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

documentDoctor({
  method: 'put',
  path: '/allergy-status',
  operationId: 'setPatientAllergyStatus',
  summary: 'Marcar se o paciente nega alergias',
  description:
    'Registra que o paciente nega alergias (`no_known_allergies`) ou volta para não informado (`unknown`). Negar alergias só vale sem alergias na lista.',
  body: allergyStatusInput,
  success: ok('Situação de alergias.', allergyStatusSchema),
  errors: { 409: conflictResponse(clinicalListConflicts.allergiesRecorded) },
});

documentDoctor(
  {
    method: 'get',
    path: '/problems',
    operationId: 'listPatientProblems',
    summary: 'Listar os problemas de um paciente',
    description: `Problemas e hipóteses com o código CID-10, os ativos primeiro. Até ${LIST_PAGE_SIZE} por página.`,
    query: problemListQuery,
    success: ok('Página de problemas.', problemPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/problems',
  operationId: 'createPatientProblem',
  summary: 'Registrar um problema',
  description:
    'Registra um problema ativo com um código CID-10 de `GET /api/icd-codes`, como hipótese ou confirmado. O mesmo código não pode estar ativo duas vezes. O paciente só vê os problemas confirmados.',
  body: problemInput,
  success: created('Problema registrado.', problemSchema),
  errors: {
    409: conflictResponse(clinicalListConflicts.duplicateProblem),
    422: errorResponse(
      'Código CID-10 inexistente (`ICD_CODE_UNAVAILABLE`), consulta de origem de outro paciente ou médico (`ORIGIN_APPOINTMENT_UNAVAILABLE`) ou data depois de hoje (`DATE_IN_FUTURE`).',
      fieldErrorExample(clinicalListRules.icdUnavailable),
    ),
  },
});

documentDoctor({
  method: 'patch',
  path: '/problems/{id}',
  operationId: 'updatePatientProblem',
  summary: 'Mudar ou resolver um problema',
  description:
    'Muda a verificação, o início ou a situação. Resolver grava `resolvedOn` (hoje se não for enviado); reativar apaga a data e falha se o mesmo código já estiver ativo.',
  body: problemUpdate,
  success: ok('Problema atualizado.', problemSchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.duplicateProblem), 422: futureDate },
});

documentDoctor({
  method: 'delete',
  path: '/problems/{id}',
  operationId: 'removePatientProblem',
  summary: 'Remover um problema registrado por engano',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

documentDoctor(
  {
    method: 'get',
    path: '/medications',
    operationId: 'listPatientMedications',
    summary: 'Listar os medicamentos de um paciente',
    description: `Medicamentos em uso e suspensos, os em uso primeiro. Até ${LIST_PAGE_SIZE} por página.`,
    query: medicationListQuery,
    success: ok('Página de medicamentos.', medicationPageSchema),
  },
  false,
);

documentDoctor({
  method: 'post',
  path: '/medications',
  operationId: 'createPatientMedication',
  summary: 'Registrar um medicamento em uso',
  description: 'Registra um medicamento em uso confirmado pelo médico logado.',
  body: medicationInput,
  success: created('Medicamento registrado.', medicationSchema),
  errors: { 422: futureDate },
});

documentDoctor({
  method: 'patch',
  path: '/medications/{id}',
  operationId: 'updatePatientMedication',
  summary: 'Mudar ou suspender um medicamento',
  description: 'Muda os campos enviados. Suspender grava `stoppedOn` (hoje se não for enviado); voltar ao uso apaga a data.',
  body: medicationUpdate,
  success: ok('Medicamento atualizado.', medicationSchema),
  errors: { 404: missing, 422: futureDate },
});

documentDoctor({
  method: 'post',
  path: '/medications/{id}/confirm',
  operationId: 'confirmPatientMedication',
  summary: 'Confirmar um medicamento relatado pelo paciente',
  description: 'Marca um relato do paciente como confirmado pelo médico logado. Registro já confirmado fica como está.',
  success: ok('Medicamento confirmado.', medicationSchema),
  errors: notFoundOnly,
});

documentDoctor({
  method: 'delete',
  path: '/medications/{id}',
  operationId: 'removePatientMedication',
  summary: 'Remover um medicamento registrado por engano',
  description: removalNote,
  success: removed,
  errors: notFoundOnly,
});

const ownReport =
  'Só vale para os próprios relatos ainda não confirmados por um médico; depois da confirmação a resposta é `ENTRY_CONFIRMED`. Registros de médicos e de outros pacientes respondem como inexistentes.';

documentPatient({
  method: 'get',
  path: '',
  operationId: 'getMyHealth',
  summary: 'Ver minha saúde',
  description: `Situação de alergias e alergias (confirmadas e relatadas pelo paciente, com \`source\` e \`confirmedBy\`), problemas ativos confirmados pelos médicos (nunca as hipóteses) e medicamentos em uso. Até ${SUMMARY_LIMIT} itens por lista.`,
  success: ok('Minha saúde.', patientHealthSchema),
});

documentPatient({
  method: 'post',
  path: '/allergies',
  operationId: 'reportMyAllergy',
  summary: 'Relatar uma alergia',
  description: 'Registra uma alergia relatada pelo paciente, que fica como relato até um médico confirmar. Tira a marcação "nego alergias".',
  body: allergyInput,
  success: created('Alergia relatada.', allergySchema),
  errors: { 409: conflictResponse(clinicalListConflicts.duplicateAllergy) },
});

documentPatient({
  method: 'patch',
  path: '/allergies/{id}',
  operationId: 'updateMyAllergy',
  summary: 'Mudar uma alergia relatada',
  description: `Muda os campos enviados. ${ownReport}`,
  body: allergyUpdate,
  success: ok('Alergia atualizada.', allergySchema),
  errors: { 404: missing, 409: conflictResponse(clinicalListConflicts.alreadyConfirmed, clinicalListConflicts.duplicateAllergy) },
});

documentPatient({
  method: 'delete',
  path: '/allergies/{id}',
  operationId: 'removeMyAllergy',
  summary: 'Remover uma alergia relatada',
  description: `${removalNote} ${ownReport}`,
  success: removed,
  errors: ownReportErrors,
});

documentPatient({
  method: 'put',
  path: '/allergy-status',
  operationId: 'setMyAllergyStatus',
  summary: 'Informar que não tenho alergias',
  description:
    'Registra que o paciente nega alergias (`no_known_allergies`) ou volta para não informado (`unknown`). Negar alergias só vale sem alergias na lista.',
  body: allergyStatusInput,
  success: ok('Situação de alergias.', allergyStatusSchema),
  errors: { 409: conflictResponse(clinicalListConflicts.allergiesRecorded) },
});

documentPatient({
  method: 'post',
  path: '/medications',
  operationId: 'reportMyMedication',
  summary: 'Relatar um medicamento em uso',
  description: 'Registra um medicamento relatado pelo paciente, que fica como relato até um médico confirmar.',
  body: medicationInput,
  success: created('Medicamento relatado.', medicationSchema),
  errors: { 422: futureDate },
});

documentPatient({
  method: 'patch',
  path: '/medications/{id}',
  operationId: 'updateMyMedication',
  summary: 'Mudar um medicamento relatado',
  description: `Muda os campos enviados, inclusive a suspensão. ${ownReport}`,
  body: medicationUpdate,
  success: ok('Medicamento atualizado.', medicationSchema),
  errors: { ...ownReportErrors, 422: futureDate },
});

documentPatient({
  method: 'delete',
  path: '/medications/{id}',
  operationId: 'removeMyMedication',
  summary: 'Remover um medicamento relatado',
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
