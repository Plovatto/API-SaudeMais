import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { runInBackground } from '../../lib/background.js';
import { clientInfo, clientNetwork } from '../../lib/client-ip.js';
import { MINUTE } from '../../lib/time.js';
import { noStore } from '../../middleware/auth.js';
import { localeOf } from '../../middleware/locale.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { loginResponseSchema, registerSchema } from '../users/user.model.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import { verifyEmailSchema } from './sign-up.model.js';
import { SIGN_UP_MAIL_LIMITS } from './sign-up.repository.js';
import { CONFIRMATION_HOURS, type SignUpService } from './sign-up.service.js';

const LIMITS = `no máximo ${SIGN_UP_MAIL_LIMITS.perNetworkPerDay} por dia para cada endereço vindos da mesma rede (/24 no IPv4, /64 no IPv6), ${SIGN_UP_MAIL_LIMITS.perAddressPerDay} por dia para cada endereço no total e um por minuto`;

documentOperation({
  method: 'post',
  path: '/api/users/register',
  operationId: 'registerUser',
  tag: tags.accounts.name,
  summary: 'Pedir a criação de uma conta',
  description: `Recebe o pedido de uma conta de paciente. A resposta é sempre 202, sem corpo, antes de qualquer consulta, exista ou não uma conta com o e-mail, para não revelar quem tem conta; o e-mail é comparado sem distinguir maiúsculas. Nenhuma conta é criada aqui: o pedido fica guardado com os próprios dados (nome, telefone, CPF, sexo, data de nascimento, senha e aceite dos termos de uso e da política de privacidade em vigor) e o e-mail recebe um link válido por ${CONFIRMATION_HOURS} horas para \`POST /api/users/verify-email\`. Cada pedido tem o seu link, e um novo pedido para o mesmo e-mail nunca altera os dados de outro. Se o e-mail já tem conta, nada muda nela e o dono recebe um aviso com o endereço de entrada e o da página "Esqueci a senha". Para pedir outro link, basta enviar o cadastro de novo. A data de nascimento não pode ser no futuro (fuso de São Paulo) nem de mais de 120 anos atrás; esse erro volta como 400, sem consultar nenhuma conta. Se o CPF já pertence a outra conta, a resposta e o e-mail são os mesmos, e só a confirmação deixa de valer. Os e-mails não repetem nada do que foi digitado e seguem limites por destinatário, contados à parte para confirmações e avisos (${LIMITS}); fora deles nada é enviado nem guardado. Pedidos não confirmados são apagados depois que vencem. Limite: 10 pedidos por hora por IP.`,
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
    'Cria a conta de paciente com os dados do pedido do link e já abre uma sessão, como o login sem "Lembrar de mim". Basta o link: a senha é a escolhida naquele pedido. Os outros pedidos pendentes do mesmo e-mail deixam de valer. Os administradores recebem o aviso `user_registered`. Se o e-mail já tem conta, ou se o CPF do pedido passou a pertencer a outra conta, o link não vale, com a mesma resposta de link vencido, para não revelar quem tem conta. Limite: 20 tentativas por IP a cada 15 minutos.',
  auth: publicSecurity,
  body: verifyEmailSchema,
  success: { status: 200, description: 'Conta criada e login feito.', schema: loginResponseSchema },
  errors: {
    400: errorResponse(
      `Dados inválidos, ou link inválido, usado ou vencido, ou e-mail ou CPF que já tem conta (\`${invalidVerificationToken.code}\`).`,
      { ...invalidVerificationToken, fields: { token: invalidVerificationToken.message } },
    ),
  },
});

export function createSignUpRouter(service: SignUpService): Router {
  const registerLimit = limitRequests(10, 60 * MINUTE);
  const verifyLimit = limitRequests(20, 15 * MINUTE);
  const register: RequestHandler = (req, res) => {
    const input = registerSchema.parse(req.body);
    service.check(input);
    const network = clientNetwork(req);
    const locale = localeOf(req);
    res.status(202).end();
    runInBackground(() => service.register(input, network, locale), 'Sign-up failed');
  };
  const verify: RequestHandler = async (req, res) => {
    res.status(200).json(await service.verify(verifyEmailSchema.parse(req.body), clientInfo(req)));
  };

  const router = Router();
  router.post('/api/users/register', registerLimit, register);
  router.post('/api/users/verify-email', noStore, verifyLimit, verify);
  return router;
}
