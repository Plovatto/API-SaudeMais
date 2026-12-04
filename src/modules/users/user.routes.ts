import { Router, type Request, type RequestHandler } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';
import {
  errorResponse,
  exampleAccountResponse,
  fieldErrorExample,
  notFoundResponse,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { wideNetworkKey } from '../../lib/client-ip.js';
import { idParams } from '../../lib/params.js';
import { MINUTE } from '../../lib/time.js';
import { authOf, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { UserController } from './user.controller.js';
import {
  cpfLocked,
  cpfUnavailable,
  currentSession,
  invalidCredentials,
  invalidCurrentPassword,
  sessionNotFound,
  userInactive,
} from './user.messages.js';
import { z } from 'zod';
import {
  changePasswordSchema,
  loginResponseSchema,
  loginSchema,
  normalizeEmail,
  profileSchema,
  sessionSchema,
  updateProfileSchema,
} from './user.model.js';

function emailOf(req: Request): string {
  const email: unknown = (req.body as { email?: unknown } | undefined)?.email;
  return typeof email === 'string' ? normalizeEmail(email).slice(0, 254) : '';
}

const ipOf = (req: Request) => ipKeyGenerator(req.ip ?? '');

const LOGIN_LIMIT_PER_NETWORK = 150;

documentOperation({
  method: 'post',
  path: '/api/users/login',
  operationId: 'login',
  tag: tags.accounts.name,
  summary: 'Sign in',
  description:
    `Checks the e-mail and password and returns a session token. A sign-up whose e-mail has not been confirmed yet has no account and gets the same response as a nonexistent e-mail. Without "Remember me", the session expires after 12 hours without use; with it, it lasts 7 days. No session lasts more than 7 days. A wrong password and a nonexistent e-mail get the same response. Limits: 30 attempts per IP, ${LOGIN_LIMIT_PER_NETWORK} attempts per network (/24 on IPv4, /48 on IPv6) and 5 wrong passwords per e-mail and IP every 15 minutes, and 50 wrong passwords per e-mail per hour. This last limit does not apply to an IP that already has a session for the account, so that getting someone else password wrong does not lock that person out on the device they use. When the server is busy, sign-ins from a device that already has a session for the account go first.`,
  auth: publicSecurity,
  body: loginSchema,
  success: { status: 200, description: 'Signed in.', schema: loginResponseSchema },
  errors: {
    401: errorResponse(`Incorrect e-mail or password (\`${invalidCredentials.code}\`).`, invalidCredentials),
    403: errorResponse(`Account deactivated (\`${userInactive.code}\`). Only shown with the correct password.`, userInactive),
    503: serverBusyResponse,
  },
});

documentOperation({
  method: 'post',
  path: '/api/users/logout',
  operationId: 'logout',
  tag: tags.accounts.name,
  summary: 'Sign out',
  description: 'Ends the session of the token sent. The account other sessions remain valid.',
  success: { status: 204, description: 'Session ended.' },
});

documentOperation({
  method: 'get',
  path: '/api/me',
  operationId: 'getProfile',
  tag: tags.profile.name,
  summary: 'View your own data',
  description:
    'Returns the data and roles of the account that owns the token, with the date of birth and the date of the last password change. Limit: 120 profile reads per minute per IP.',
  success: { status: 200, description: 'Account data.', schema: profileSchema },
});

documentOperation({
  method: 'patch',
  path: '/api/me',
  operationId: 'updateProfile',
  tag: tags.profile.name,
  summary: 'Update personal and identification data',
  description:
    'Updates only the fields sent; if one of them is refused, nothing changes. The date of birth cannot be in the future (São Paulo time zone) or before 1900, and cannot be removed. The CPF can only be provided while the account has none: once saved, only the clinic staff can correct it, so that the account does not change identity. The sex can be corrected but not removed. The e-mail cannot be changed in this version. The language goes with `localeChosen`: the client saves the system language with `localeChosen: false` on each sign-in while the person has not picked one, and `localeChosen: true` when the person switches it by hand; omitting the flag counts as automatic. Limits: 120 profile requests per minute per IP and 10 refused changes per account every hour.',
  body: updateProfileSchema,
  success: { status: 200, description: 'Data updated.', schema: profileSchema },
  errors: {
    409: errorResponse(
      `CPF already used by another account (\`${cpfUnavailable.code}\`, without saying which) or different from the CPF already saved (\`${cpfLocked.code}\`).`,
      fieldErrorExample(cpfUnavailable),
    ),
  },
});

documentOperation({
  method: 'post',
  path: '/api/me/password',
  operationId: 'changePassword',
  tag: tags.profile.name,
  summary: 'Change the password',
  description:
    'Requires the current password. After the change, all other sessions of the account are ended; the current session continues. Limits: 10 attempts per IP and 5 wrong current passwords per account every 15 minutes.',
  body: changePasswordSchema,
  success: { status: 204, description: 'Password changed.' },
  errors: {
    403: exampleAccountResponse,
    422: errorResponse(
      `Incorrect current password (\`${invalidCurrentPassword.code}\`).`,
      fieldErrorExample(invalidCurrentPassword),
    ),
    503: serverBusyResponse,
  },
});

documentOperation({
  method: 'get',
  path: '/api/me/sessions',
  operationId: 'listSessions',
  tag: tags.profile.name,
  summary: 'List active sessions',
  description:
    'Lists the sessions that are still valid, from the most recently used to the oldest, marking the current one. Limit: 120 profile requests per minute per IP.',
  success: { status: 200, description: 'Active sessions.', schema: z.array(sessionSchema) },
});

documentOperation({
  method: 'delete',
  path: '/api/me/sessions',
  operationId: 'logoutEverywhere',
  tag: tags.profile.name,
  summary: 'Sign out of all sessions',
  description: 'Ends all sessions of the account, including the current one.',
  success: { status: 204, description: 'Sessions ended.' },
});

documentOperation({
  method: 'delete',
  path: '/api/me/sessions/others',
  operationId: 'endOtherSessions',
  tag: tags.profile.name,
  summary: 'End the other sessions',
  description: 'Ends all sessions of the account except the current one. Limit: 60 session requests per minute per IP.',
  success: { status: 204, description: 'Other sessions ended.' },
});

documentOperation({
  method: 'delete',
  path: '/api/me/sessions/{id}',
  operationId: 'endSession',
  tag: tags.profile.name,
  summary: 'End a session',
  description:
    'Ends a session of the own account, such as one on a device the person does not recognize. The current session cannot be ended here: use sign out. A session from another account answers 404, without revealing whether it exists. Limit: 60 session requests per minute per IP.',
  params: idParams,
  success: { status: 204, description: 'Session ended.' },
  errors: {
    404: notFoundResponse(sessionNotFound),
    422: errorResponse(`This is the session in use (\`${currentSession.code}\`).`, currentSession),
  },
});

interface UserRouterDeps {
  controller: UserController;
  requireAuth: RequestHandler;
  knownDevice: (email: string, ip: string | undefined) => Promise<boolean>;
}

export function createUserRouter({ controller, requireAuth, knownDevice }: UserRouterDeps): Router {
  const loginLimitByIp = limitRequests(30, 15 * MINUTE);
  const loginLimitByNetwork = limitRequests(LOGIN_LIMIT_PER_NETWORK, 15 * MINUTE, { keyGenerator: wideNetworkKey });
  const loginLimitByEmailAndIp = limitRequests(5, 15 * MINUTE, {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => `${emailOf(req)}|${ipOf(req)}`,
  });
  const loginLimitByEmail = limitRequests(50, 60 * MINUTE, {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => emailOf(req) || `ip:${ipOf(req)}`,
    skip: (req) => knownDevice(emailOf(req), req.ip),
  });
  const sessionLimit = limitRequests(60);
  const profileLimit = limitRequests(120);
  const profileRefusalsByAccount = limitRequests(10, 60 * MINUTE, {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => authOf(req).user.id,
  });
  const passwordLimit = limitRequests(10, 15 * MINUTE);
  const passwordLimitByAccount = limitRequests(5, 15 * MINUTE, {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => authOf(req).user.id,
  });

  const router = Router();
  router.post('/api/users/login', noStore, loginLimitByNetwork, loginLimitByIp, loginLimitByEmailAndIp, loginLimitByEmail, controller.login);
  router.post('/api/users/logout', sessionLimit, requireAuth, controller.logout);
  router.get('/api/me', noStore, profileLimit, requireAuth, controller.profile);
  router.patch('/api/me', noStore, profileLimit, requireAuth, profileRefusalsByAccount, controller.updateProfile);
  router.post('/api/me/password', passwordLimit, requireAuth, passwordLimitByAccount, controller.changePassword);
  router.get('/api/me/sessions', noStore, profileLimit, requireAuth, controller.sessions);
  router.delete('/api/me/sessions', sessionLimit, requireAuth, controller.logoutEverywhere);
  router.delete('/api/me/sessions/others', sessionLimit, requireAuth, controller.endOtherSessions);
  router.delete('/api/me/sessions/:id', sessionLimit, requireAuth, controller.endSession);
  return router;
}
