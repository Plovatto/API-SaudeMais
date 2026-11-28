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
import { VERIFY_TOKEN_HOURS, type SignUpService } from './sign-up.service.js';

documentOperation({
  method: 'post',
  path: '/api/users/register',
  operationId: 'registerUser',
  tag: tags.accounts.name,
  summary: 'Criar conta',
  description: `Pede o cadastro de uma conta de paciente. A resposta é sempre 202, sem corpo, exista ou não uma conta com o e-mail, para não revelar quem tem conta; o e-mail é comparado sem distinguir maiúsculas. E-mail novo: a conta é criada sem confirmação, com o aceite dos termos de uso e da política de privacidade em vigor, e recebe um link válido por ${VERIFY_TOKEN_HOURS} horas para \`POST /api/users/verify-email\`; só depois dele é possível entrar. E-mail de conta já confirmada: nada muda nela e o dono recebe um aviso de que já tem conta, com o endereço de entrada e um link para criar uma nova senha (ou, se a conta estiver desativada, a orientação de falar com a clínica). E-mail de cadastro ainda não confirmado: como ninguém provou ser dono dele, nome, telefone, senha e aceite são substituídos e um novo link é enviado, invalidando o anterior. Os e-mails seguem os limites por conta de \`POST /api/password-reset/request\` (um a cada 30 segundos e 5 por hora); fora deles nada é enviado nem alterado. Cadastros nunca confirmados são apagados depois de 7 dias. Limite: 10 cadastros por hora por IP.`,
  auth: publicSecurity,
  body: registerSchema,
  success: { status: 202, description: 'Pedido recebido. A confirmação ou o aviso segue por e-mail.' },
});

documentOperation({
  method: 'post',
  path: '/api/users/verify-email',
  operationId: 'verifyEmail',
  tag: tags.accounts.name,
  summary: 'Confirmar o e-mail e entrar',
  description:
    'Confirma o e-mail com o token do link enviado no cadastro e já abre uma sessão, como o login sem "Lembrar de mim". O token vale uma vez só e não serve para redefinir senha; os links de redefinição e de criação de senha também confirmam o e-mail quando usados. Ao confirmar, os administradores recebem o aviso `user_registered`. Limite: 20 tentativas por IP a cada 15 minutos.',
  auth: publicSecurity,
  body: verifyEmailSchema,
  success: { status: 200, description: 'E-mail confirmado e login feito.', schema: loginResponseSchema },
  errors: {
    400: errorResponse(
      `Dados inválidos, ou link inválido, usado ou vencido (\`${invalidVerificationToken.code}\`).`,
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
  description: `Envia um novo link de confirmação, válido por ${VERIFY_TOKEN_HOURS} horas, se houver um cadastro ainda não confirmado com o e-mail; o link anterior deixa de valer. A resposta é sempre 204, para não revelar quem tem conta. Segue os limites por conta do cadastro (um e-mail a cada 30 segundos e 5 por hora). Limite: 10 pedidos por IP a cada 15 minutos e 30 por dia.`,
  auth: publicSecurity,
  body: resendVerificationSchema,
  success: { status: 204, description: 'Pedido recebido. Se houver cadastro pendente com o e-mail, o link segue por e-mail.' },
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
