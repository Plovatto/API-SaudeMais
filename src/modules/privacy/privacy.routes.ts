import { Router, type Request, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  exampleAccountResponse,
  fieldErrorExample,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { HOUR, MINUTE } from '../../lib/time.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { invalidCurrentPassword } from '../users/user.messages.js';
import type { PrivacyController } from './privacy.controller.js';
import { DELETION_CONFIRMATION_WORD, deletionNotAllowed } from './privacy.messages.js';
import { consentsSchema, deletionRequestSchema } from './privacy.model.js';

documentOperation({
  method: 'get',
  path: '/api/me/consents',
  operationId: 'listConsents',
  tag: tags.profile.name,
  summary: 'Ver os termos aceitos',
  description:
    'Devolve a versão em vigor dos termos de uso e da política de privacidade e os aceites da conta dona do token, com data. Limite: 120 requisições por minuto por IP.',
  success: { status: 200, description: 'Versão atual e aceites.', schema: consentsSchema },
});

documentOperation({
  method: 'get',
  path: '/api/me/data-export',
  operationId: 'exportPersonalData',
  tag: tags.profile.name,
  summary: 'Baixar os próprios dados',
  description:
    'Gera um arquivo JSON com os dados pessoais da conta dona do token, para a portabilidade prevista na LGPD: `account` (perfil, papéis e aceites dos termos), `sessions` (navegador e datas, sem tokens nem IP), `emailPreferences`, `bookings` (agendamentos como paciente, com a confirmação de presença, os eventos e só o nome do médico), `healthMetrics`, `examResults` (versão atual de cada resultado) e `notifications`. As chaves ficam em inglês e os valores saem como guardados; nomes de unidades, especialidades e exames seguem o idioma da requisição. Nenhum dado de outras pessoas entra, além do nome do médico dos próprios agendamentos. Responde como anexo (`Content-Disposition: attachment; filename=meus-dados-<data>.json`, ou `my-data-<data>.json` em inglês) e sem cache. Cada exportação fica na auditoria como `user.data_exported`. Limite: 3 exportações por hora por conta.',
  success: {
    status: 200,
    description: 'Arquivo JSON com os dados da conta.',
    file: {
      mediaTypes: ['application/json'],
      disposition:
        'Sempre `attachment`, com o nome `meus-dados-<data em São Paulo>.json` (em inglês, `my-data-<data em São Paulo>.json`).',
      example: 'attachment; filename=meus-dados-2026-11-29.json',
    },
  },
});

documentOperation({
  method: 'post',
  path: '/api/me/deletion',
  operationId: 'deleteAccount',
  tag: tags.profile.name,
  summary: 'Excluir a própria conta',
  description: `Exclui a conta de quem está logado, de qualquer perfil, como prevê a LGPD. Exige a senha atual e a palavra de confirmação (\`${DELETION_CONFIRMATION_WORD.pt}\` ou \`${DELETION_CONFIRMATION_WORD.en}\`). Numa só transação: cancela os agendamentos futuros como paciente (como cancelamento do paciente, com motivo do sistema e aviso ao médico) e, para quem é médico, as consultas futuras que ia atender (como cancelamento do médico, com motivo do sistema e aviso a cada paciente); apaga nome, e-mail, telefone, nascimento, idioma e senha, encerra todas as sessões e remove preferências de e-mail, notificações, links pendentes e links de confirmação de presença. Consultas, exames, resultados e medidas já registrados ficam guardados, ligados à conta pseudonimizada, pelo prazo legal do prontuário. O nome de quem é médico continua nos atendimentos e documentos que assinou, como exige o prontuário; os dados de contato e de acesso são apagados do mesmo jeito. Um e-mail de despedida vai para o endereço antigo. Depois disso, o login com o e-mail antigo responde como e-mail inexistente. O único administrador ativo recebe 409 e precisa dar o perfil de administrador a outra pessoa antes. Fica na auditoria como \`user.anonymized\`. Limites: 10 tentativas por IP e 5 senhas atuais erradas por conta a cada 15 minutos.`,
  body: deletionRequestSchema,
  success: { status: 204, description: 'Conta excluída; a sessão usada deixa de valer.' },
  errors: {
    403: exampleAccountResponse,
    409: conflictResponse(deletionNotAllowed),
    422: errorResponse(
      `Senha atual incorreta (\`${invalidCurrentPassword.code}\`).`,
      fieldErrorExample(invalidCurrentPassword),
    ),
    503: serverBusyResponse,
  },
});

interface PrivacyRouterDeps {
  controller: PrivacyController;
  requireAuth: RequestHandler;
}

export function createPrivacyRouter({ controller, requireAuth }: PrivacyRouterDeps): Router {
  const byAccount = { keyGenerator: (req: Request) => authOf(req).user.id };
  const exportLimitByIp = limitRequests(30, HOUR);
  const exportLimitByAccount = limitRequests(3, HOUR, byAccount);
  const deletionLimit = limitRequests(10, 15 * MINUTE);
  const deletionLimitByAccount = limitRequests(5, 15 * MINUTE, { ...byAccount, skipSuccessfulRequests: true });

  const readLimit = limitRequests(120);

  const router = Router();
  router.get('/api/me/consents', noStore, readLimit, requireAuth, controller.consents);
  router.get('/api/me/data-export', noStore, exportLimitByIp, requireAuth, exportLimitByAccount, controller.exportData);
  router.post('/api/me/deletion', noStore, deletionLimit, requireAuth, deletionLimitByAccount, controller.deleteAccount);
  return router;
}
