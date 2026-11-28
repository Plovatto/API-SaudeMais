import '../../docs/zod-extend.js';
import { z } from 'zod';
import { registry } from '../../docs/registry.js';
import { linkToken } from '../password-reset/password-reset.model.js';

export const verifyEmailSchema = registry.register('EmailVerification', z.strictObject({ token: linkToken }));

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
