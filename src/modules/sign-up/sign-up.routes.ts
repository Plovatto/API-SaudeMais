import { Router, type RequestHandler } from 'express';
import { errorResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { runInBackground } from '../../lib/background.js';
import { clientInfo, clientNetwork, wideNetworkKey } from '../../lib/client-ip.js';
import { MINUTE } from '../../lib/time.js';
import { noStore } from '../../middleware/auth.js';
import { localeOf } from '../../middleware/locale.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { loginResponseSchema, registerSchema } from '../users/user.model.js';
import { invalidVerificationToken } from './sign-up.messages.js';
import { signUpReceiptSchema, verifyEmailSchema } from './sign-up.model.js';
import { SIGN_UP_MAIL_LIMITS } from './sign-up.repository.js';
import { CONFIRMATION_HOURS, type SignUpService } from './sign-up.service.js';

const LIMITS = `at most ${SIGN_UP_MAIL_LIMITS.perAddressPerNetworkPerDay} per day for each address coming from the same network (/24 on IPv4, /64 on IPv6), ${SIGN_UP_MAIL_LIMITS.perAddressPerDay} per day for each address in total and one per minute`;

const REQUESTER_LIMITS = `${SIGN_UP_MAIL_LIMITS.perNetworkPerDay} requests per day from the same network, whatever the addresses, and ${SIGN_UP_MAIL_LIMITS.totalPerHour} e-mails per hour and ${SIGN_UP_MAIL_LIMITS.totalPerDay} per day for the whole system`;

const REGISTER_LIMIT_PER_NETWORK = 30;

documentOperation({
  method: 'post',
  path: '/api/users/register',
  operationId: 'registerUser',
  tag: tags.accounts.name,
  summary: 'Request account creation',
  description: `Receives a request for a patient account. The response is always 202, sent before any lookup, whether or not an account exists with the e-mail, so it does not reveal who has an account; its body only carries \`requestKey\`, a random secret of this request that the device keeps and sends when the link is opened. The e-mail is compared case-insensitively. No account is created here: the request is stored with its own data (name, phone, CPF, sex, birth date, password and acceptance of the terms of use and privacy policy in force) and the e-mail receives a link valid for ${CONFIRMATION_HOURS} hours for \`POST /api/users/verify-email\`. Each request has its own link, and a new request for the same e-mail never changes the data of another. If the e-mail already has an account, nothing changes on it and its owner receives a notice with the sign-in address and the one for the "Forgot password" page. To request another link, just submit the sign-up again. The birth date cannot be in the future (São Paulo time zone) or more than 120 years ago; that error comes back as 400, without looking up any account. The response and the e-mail never depend on whether the CPF already belongs to another account. The e-mails do not repeat anything that was typed and follow per-recipient limits, counted separately for confirmations and notices (${LIMITS}); beyond them nothing is sent, but the request is still kept, so its \`requestKey\` works with any link already sent to the address. Requests beyond the limits of whoever asks (${REQUESTER_LIMITS}) are neither sent nor stored. Unconfirmed requests are deleted after they expire. Limits: 10 requests per hour per IP and ${REGISTER_LIMIT_PER_NETWORK} per hour per network (/24 on IPv4, /48 on IPv6).`,
  auth: publicSecurity,
  body: registerSchema,
  success: {
    status: 202,
    description: 'Request received. The confirmation or the notice follows by e-mail.',
    schema: signUpReceiptSchema,
  },
});

documentOperation({
  method: 'post',
  path: '/api/users/verify-email',
  operationId: 'verifyEmail',
  tag: tags.accounts.name,
  summary: 'Confirm the e-mail, create the account and sign in',
  description:
    'Confirms the e-mail, creates the patient account and opens a session right away, like signing in without "Remember me". With the `requestKey` of a pending request for the same e-mail, the account gets the data of that request, password included, even when the opened link came from another request for the address. Without it, the link only proves who owns the mailbox: the account gets the name and language of the link\'s request, no phone, CPF, sex or birth date, and no usable password, which is then created through "Forgot password". The other pending requests for the same e-mail stop being valid. Administrators receive the `user_registered` notice. A CPF that already belongs to another account changes nothing in the response or in what the new account shows: the CPF stays held, unverified and not bound to the account, until the clinic team reviews it, and the notice carries `cpfHeld`. If the e-mail already has an account, the link is not valid, with the same response as an expired link. Limit: 20 attempts per IP every 15 minutes.',
  auth: publicSecurity,
  body: verifyEmailSchema,
  success: { status: 200, description: 'Account created and signed in.', schema: loginResponseSchema },
  errors: {
    400: errorResponse(
      `Invalid data, or invalid, used or expired link, or an e-mail that already has an account (\`${invalidVerificationToken.code}\`).`,
      { ...invalidVerificationToken, fields: { token: invalidVerificationToken.message } },
    ),
  },
});

export function createSignUpRouter(service: SignUpService): Router {
  const registerLimit = limitRequests(10, 60 * MINUTE);
  const registerLimitByNetwork = limitRequests(REGISTER_LIMIT_PER_NETWORK, 60 * MINUTE, {
    keyGenerator: wideNetworkKey,
  });
  const verifyLimit = limitRequests(20, 15 * MINUTE);
  const register: RequestHandler = (req, res) => {
    const input = registerSchema.parse(req.body);
    service.check(input);
    const network = clientNetwork(req);
    const locale = localeOf(req);
    const { requestKey, requestKeyHash } = service.requestKey();
    res.status(202).json({ requestKey });
    runInBackground(() => service.register(input, network, locale, requestKeyHash), 'Sign-up failed');
  };
  const verify: RequestHandler = async (req, res) => {
    res.status(200).json(await service.verify(verifyEmailSchema.parse(req.body), clientInfo(req)));
  };

  const router = Router();
  router.post('/api/users/register', registerLimitByNetwork, registerLimit, register);
  router.post('/api/users/verify-email', noStore, verifyLimit, verify);
  return router;
}
