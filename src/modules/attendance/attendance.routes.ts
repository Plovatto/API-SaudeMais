import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { MINUTE } from '../../lib/time.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import {
  attendanceLinkExpired,
  attendanceNotConfirmable,
  bookingNotFound,
  invalidAttendanceToken,
} from './attendance.messages.js';
import {
  attendanceCancelSchema,
  attendancePreviewSchema,
  attendanceTokenSchema,
  confirmOwnAttendanceSchema,
  ownAttendanceSchema,
} from './attendance.model.js';
import type { AttendanceService } from './attendance.service.js';

const path = '/api/attendance';

const linkLimits =
  'Limite: 30 requisições por IP a cada 15 minutos na prévia e 10 a cada 15 minutos para confirmar ou cancelar.';

const tokenErrors = {
  400: errorResponse(
    'Dados inválidos, ou token que não corresponde a nenhum link de presença (`INVALID_ATTENDANCE_TOKEN`).',
    { message: invalidAttendanceToken, code: 'INVALID_ATTENDANCE_TOKEN', fields: { token: invalidAttendanceToken } },
  ),
  409: conflictResponse(attendanceLinkExpired),
  503: serverBusyResponse,
};

const tokenRule =
  'O token vem do link do lembrete por e-mail (`/presenca#token=...`), criado quando o lembrete é enviado; só o hash fica guardado. Ele vale enquanto o agendamento está confirmado, no horário do lembrete, e até o horário começar. Se o agendamento passou, mudou de horário ou foi cancelado, ou se o link já foi usado para cancelar, a resposta é `ATTENDANCE_LINK_EXPIRED`, sem dados do agendamento.';

documentOperation({
  method: 'post',
  path: `${path}/preview`,
  operationId: 'previewAttendance',
  tag: tags.attendance.name,
  summary: 'Ver o resumo do agendamento pelo link de presença',
  description: `Devolve só o necessário para a tela de presença: tipo, horário, médico e especialidade ou exame, unidade e endereço, se a presença já foi confirmada e se cancelar agora seria tardio. Não muda nada; usa POST para o token não ir para a URL nem para os logs. Sem login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceTokenSchema,
  success: { status: 200, description: 'Resumo do agendamento.', schema: attendancePreviewSchema },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: `${path}/confirm`,
  operationId: 'confirmAttendance',
  tag: tags.attendance.name,
  summary: 'Confirmar presença pelo link do lembrete',
  description: `Marca que o paciente vai comparecer, registra o evento \`attendance_confirmed\` e devolve o resumo atualizado. Repetir é seguro: a primeira confirmação vale e nada muda. O link continua valendo para cancelar depois. Sem login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceTokenSchema,
  success: { status: 200, description: 'Presença confirmada.', schema: attendancePreviewSchema },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: `${path}/cancel`,
  operationId: 'cancelAttendance',
  tag: tags.attendance.name,
  summary: 'Cancelar o agendamento pelo link do lembrete',
  description: `Cancela o agendamento com as mesmas regras e efeitos do cancelamento pelo paciente no app: dentro da janela da política fica marcado como tardio, o evento \`cancelled\` é registrado, a vaga volta a ficar livre e, depois do commit, o médico recebe \`appointment_cancelled_by_patient\`. O motivo é opcional. O link vale uma vez só para cancelar. Sem login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceCancelSchema,
  success: { status: 204, description: 'Agendamento cancelado.' },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: '/api/patient/bookings/{id}/attendance',
  operationId: 'confirmOwnAttendance',
  tag: tags.attendance.name,
  summary: 'Confirmar presença pelo app',
  description:
    'O paciente logado confirma que vai comparecer a uma consulta ou exame dele que está confirmado e ainda não começou, e o evento `attendance_confirmed` é registrado. Envie em `startsAt` o início que a tela mostrava: se o agendamento mudou, foi cancelado ou já começou, a resposta é `INVALID_STATE` e nada muda. Repetir é seguro e devolve a primeira confirmação. Para os demais usuários, responde como inexistente. Limite: 60 requisições por minuto por IP.',
  params: idParams,
  body: confirmOwnAttendanceSchema,
  success: { status: 200, description: 'Presença confirmada.', schema: ownAttendanceSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(bookingNotFound),
    409: conflictResponse(attendanceNotConfirmable),
  },
});

interface AttendanceRouterDeps {
  service: AttendanceService;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createAttendanceRouter({ service, requireAuth, requirePatient }: AttendanceRouterDeps): Router {
  const previewLimit = limitRequests(30, 15 * MINUTE);
  const actionLimit = limitRequests(10, 15 * MINUTE);
  const writeLimit = limitRequests(60);
  const preview: RequestHandler = async (req, res) => {
    res.json(await service.preview(attendanceTokenSchema.parse(req.body)));
  };
  const confirm: RequestHandler = async (req, res) => {
    res.json(await service.confirm(attendanceTokenSchema.parse(req.body)));
  };
  const cancel: RequestHandler = async (req, res) => {
    await service.cancel(attendanceCancelSchema.parse(req.body));
    res.status(204).end();
  };
  const confirmOwn: RequestHandler = async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await service.confirmOwn(id, authOf(req).user.id, confirmOwnAttendanceSchema.parse(req.body)));
  };

  const router = Router();
  router.post(`${path}/preview`, previewLimit, noStore, preview);
  router.post(`${path}/confirm`, actionLimit, noStore, confirm);
  router.post(`${path}/cancel`, actionLimit, noStore, cancel);
  router.post('/api/patient/bookings/:id/attendance', writeLimit, noStore, requireAuth, requirePatient, confirmOwn);
  return router;
}
