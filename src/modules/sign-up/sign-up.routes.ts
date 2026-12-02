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

const LIMITS = `at most ${SIGN_UP_MAIL_LIMITS.perNetworkPerDay} per day for each address coming from the same network (/24 on IPv4, /64 on IPv6), ${SIGN_UP_MAIL_LIMITS.perAddressPerDay} per day for each address in total and one per minute`;

documentOperation({
  method: 'post',
  path: '/api/users/register',
  operationId: 'registerUser',
  tag: tags.accounts.name,
  summary: 'Request account creation',
  description: `Receives a request for a patient account. The response is always 202, with no body, sent before any lookup, whether or not an account exists with the e-mail, so it does not reveal who has an account; the e-mail is compared case-insensitively. No account is created here: the request is stored with its own data (name, phone, CPF, sex, birth date, password and acceptance of the terms of use and privacy policy in force) and the e-mail receives a link valid for ${CONFIRMATION_HOURS} hours for \`POST /api/users/verify-email\`. Each request has its own link, and a new request for the same e-mail never changes the data of another. If the e-mail already has an account, nothing changes on it and its owner receives a notice with the sign-in address and the one for the "Forgot password" page. To request another link, just submit the sign-up again. The birth date cannot be in the future (São Paulo time zone) or more than 120 years ago; that error comes back as 400, without looking up any account. If the CPF already belongs to another account, the response and the e-mail are the same, and only the confirmation stops being valid. The e-mails do not repeat anything that was typed and follow per-recipient limits, counted separately for confirmations and notices (${LIMITS}); beyond them nothing is sent or stored. Unconfirmed requests are deleted after they expire. Limit: 10 requests per hour per IP.`,
  auth: publicSecurity,
  body: registerSchema,
  success: { status: 202, description: 'Request received. The confirmation or the notice follows by e-mail.' },
});

documentOperation({
  method: 'post',
  path: '/api/users/verify-email',
  operationId: 'verifyEmail',
  tag: tags.accounts.name,
  summary: 'Confirm the e-mail, create the account and sign in',
  description:
    'Creates the patient account with the data from the link\'s request and opens a session right away, like signing in without "Remember me". The link is enough: the password is the one chosen in that request. The other pending requests for the same e-mail stop being valid. Administrators receive the `user_registered` notice. If the e-mail already has an account, or if the request\'s CPF now belongs to another account, the link is not valid, with the same response as an expired link, so it does not reveal who has an account. Limit: 20 attempts per IP every 15 minutes.',
  auth: publicSecurity,
  body: verifyEmailSchema,
  success: { status: 200, description: 'Account created and signed in.', schema: loginResponseSchema },
  errors: {
    400: errorResponse(
      `Invalid data, or invalid, used or expired link, or an e-mail or CPF that already has an account (\`${invalidVerificationToken.code}\`).`,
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
