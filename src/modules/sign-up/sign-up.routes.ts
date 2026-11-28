import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { runInBackground } from '../../lib/background.js';
import { clientInfo } from '../../lib/client-ip.js';
import { DAY, MINUTE } from '../../lib/time.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { loginResponseSchema, registerSchema } from '../users/user.model.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import { resendVerificationSchema, verifyEmailSchema } from './sign-up.model.js';
import { SIGN_UP_MAIL_LIMITS } from './sign-up.repository.js';
import { CONFIRMATION_HOURS, type SignUpService } from './sign-up.service.js';

const LIMITS = `${SIGN_UP_MAIL_LIMITS.perAddressPerDay} por dia e um por minuto para cada endereço`;

documentOperation({
  method: 'post',
  path: '/api/users/register',
  operationId: 'registerUser',
  tag: tags.accounts.name,
  summary: 'Pedir a criação de uma conta',
  description: `Recebe o pedido de uma conta de paciente. A resposta é sempre 202, sem corpo, antes de qualquer consulta, exista ou não uma conta com o e-mail, para não revelar quem tem conta; o e-mail é comparado sem distinguir maiúsculas. Nenhuma conta é criada aqui: o pedido fica guardado com os próprios dados (nome, telefone, senha e aceite dos termos de uso e da política de privacidade em vigor) e o e-mail recebe um link válido por ${CONFIRMATION_HOURS} horas para \`POST /api/users/verify-email\`. Cada pedido tem o seu link, e um novo pedido para o mesmo e-mail nunca altera os dados de outro. Se o e-mail já tem conta, nada muda nela e o dono recebe um aviso com o endereço de entrada e o da página "Esqueci a senha". Os e-mails não repetem nada do que foi digitado e seguem limites por destinatário (confirmações e avisos: ${LIMITS}); fora deles nada é enviado nem guardado. Pedidos não confirmados são apagados depois que vencem. Limite: 10 pedidos por hora por IP.`,
  auth: publicSecurity,
  body: registerSchema,
  success: { status: 202, description: 'Pedido recebido. A confirmação ou o aviso segue por e-mail.' },
});

documentOperation({
  method: 'post',
  path: '/api/users/verify-email',
  operationId: 'verifyEmail',
  tag: tags.accounts.name,
  summary: 'Confirmar o e-mail, criar a conta e entrar',
  description:
    'Cria a conta de paciente com os dados do pedido do link e já abre uma sessão, como o login sem "Lembrar de mim". Basta o link: a senha é a escolhida naquele pedido. Os outros pedidos pendentes do mesmo e-mail deixam de valer. Os administradores recebem o aviso `user_registered`. Se o e-mail já tem conta, o link não vale. Limite: 20 tentativas por IP a cada 15 minutos.',
  auth: publicSecurity,
  body: verifyEmailSchema,
  success: { status: 200, description: 'Conta criada e login feito.', schema: loginResponseSchema },
  errors: {
    400: errorResponse(
      `Dados inválidos, ou link inválido, usado ou vencido, ou e-mail que já tem conta (\`${invalidVerificationToken.code}\`).`,
      { ...invalidVerificationToken, fields: { token: invalidVerificationToken.message } },
    ),
  },
});

documentOperation({
  method: 'post',
  path: '/api/users/verify-email/resend',
  operationId: 'resendEmailVerification',
  tag: tags.accounts.name,
  summary: 'Pedir um novo link de confirmação',
  description: `Se o e-mail tem pedido de conta pendente e ainda não tem conta, envia um novo link, válido por ${CONFIRMATION_HOURS} horas, para o pedido mais recente; o link anterior desse pedido deixa de valer. A resposta é sempre 204, antes de qualquer consulta, para não revelar quem tem conta. Segue os limites por destinatário das confirmações (${LIMITS}). Limite: 10 pedidos por IP a cada 15 minutos e 30 por dia.`,
  auth: publicSecurity,
  body: resendVerificationSchema,
  success: { status: 204, description: 'Pedido recebido. Se houver pedido pendente com o e-mail, o link segue por e-mail.' },
});

export function createSignUpRouter(service: SignUpService): Router {
  const registerLimit = limitRequests(10, 60 * MINUTE);
  const verifyLimit = limitRequests(20, 15 * MINUTE);
  const resendLimit = limitRequests(10, 15 * MINUTE);
  const resendDailyLimit = limitRequests(30, DAY);
  const register: RequestHandler = (req, res) => {
    const input = registerSchema.parse(req.body);
    res.status(202).end();
    runInBackground(() => service.register(input), 'Sign-up failed');
  };
  const verify: RequestHandler = async (req, res) => {
    res.status(200).json(await service.verify(verifyEmailSchema.parse(req.body), clientInfo(req)));
  };
  const resend: RequestHandler = (req, res) => {
    const input = resendVerificationSchema.parse(req.body);
    res.status(204).end();
    runInBackground(() => service.resend(input), 'E-mail verification resend failed');
  };

  const router = Router();
  router.post('/api/users/register', registerLimit, register);
  router.post('/api/users/verify-email', noStore, verifyLimit, verify);
  router.post('/api/users/verify-email/resend', resendLimit, resendDailyLimit, resend);
  return router;
}
