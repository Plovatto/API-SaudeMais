import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { linkToken } from '../password-reset/password-reset.model.js';
import { email } from '../users/user.model.js';

export const verifyEmailSchema = registry.register('EmailVerification', z.strictObject({ token: linkToken }));

export const resendVerificationSchema = registry.register('EmailVerificationResend', z.strictObject({ email }));

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
