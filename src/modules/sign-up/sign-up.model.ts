import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { localized } from '../../lib/messages.js';
import { linkToken } from '../password-reset/password-reset.model.js';
import { TOKEN_PATTERN } from '../users/user.token.js';
import { invalidRequestKey } from './sign-up.messages.js';

const REQUEST_KEY_EXAMPLE = 'Xb7Kq2mN9pLr4sVt6wYz1aCd3eFg5hJk8oIu0nRy_-Q';

const requestKey = z.string().regex(TOKEN_PATTERN, localized(invalidRequestKey));

export const signUpReceiptSchema = registry.register(
  'SignUpReceipt',
  z.object({
    requestKey: requestKey.openapi({
      description:
        'Secret of this request, random and shaped the same whatever happens to the request. Keep it on the device that signed up and send it with `POST /api/users/verify-email`: it proves that whoever opens the link is whoever asked for the account.',
      example: REQUEST_KEY_EXAMPLE,
    }),
  }),
);

export const verifyEmailSchema = registry.register(
  'EmailVerification',
  z.strictObject({
    token: linkToken,
    requestKey: requestKey.optional().openapi({
      description:
        'The `requestKey` returned by `POST /api/users/register` on this device. Without it, or with the key of a request for another e-mail, the link still confirms the e-mail, but nothing typed in the request (password, phone, CPF, sex, birth date) is used.',
      example: REQUEST_KEY_EXAMPLE,
    }),
  }),
);

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
