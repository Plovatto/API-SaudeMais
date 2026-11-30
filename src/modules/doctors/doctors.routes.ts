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
  summary: 'Listar médicos',
  description:
    'Médicos que atendem, em ordem alfabética, com todas as especialidades ativas (na ordem do médico, a principal primeiro, cada uma com o RQE quando informado), unidade e registro profissional. `specialtyId` traz os médicos que atendem essa especialidade entre qualquer uma das suas, `id` traz um médico só e `search` procura no nome, sem distinguir acentos nem maiúsculas. Só aparecem contas ativas com perfil médico, ao menos uma especialidade ativa e unidade ativa. Limite: 120 requisições por minuto por IP.',
  query: doctorsQuery,
  success: { status: 200, description: 'Página de médicos.', schema: doctorPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/doctors/{id}/availability',
  operationId: 'getDoctorAvailability',
  tag: tags.scheduling.name,
  summary: 'Ver as vagas livres de um médico',
  description: `Vagas livres do médico entre \`from\` e \`to\` (datas de São Paulo, até ${MAX_AVAILABILITY_DAYS} dias por vez), agrupadas por dia. Cada vaga dura o tempo de consulta escolhido pelo médico ou, sem escolha, o da especialidade, começa no início de uma faixa do médico em passos dessa duração e cabe inteira na faixa e no horário da unidade. Vagas antes da antecedência mínima, depois do horizonte da política de agendamento ou já ocupadas não aparecem, e dias bloqueados pelo médico ou sem vaga ficam de fora. Para agendar, envie o \`startsAt\` recebido, sem montar o horário no cliente. Na tela de reagendar, envie \`rescheduling\` com o id da consulta: ela deixa de ocupar a agenda na lista, e o horário atual dela aparece como vaga. Limite: 120 requisições por minuto por IP.`,
  params: idParams,
  query: availabilityQuery,
  success: { status: 200, description: 'Dias com vagas livres.', schema: availabilitySchema },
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
