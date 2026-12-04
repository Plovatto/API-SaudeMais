import type { Request, RequestHandler } from 'express';
import { AppError } from '../lib/app-error.js';
import type { Message } from '../lib/messages.js';
import type { Actor } from '../lib/audit.js';
import { clientIp } from '../lib/client-ip.js';
import { enterOwner } from '../lib/request-owner.js';
import type { Role } from '../database/schema/users.js';
import type { AuthContext, UserService } from '../modules/users/user.service.js';

const contexts = new WeakMap<Request, AuthContext>();

export const UNAUTHENTICATED_MESSAGE: Message = {
  pt: 'Sua sessão expirou. Entre novamente.',
  en: 'Your session has expired. Please sign in again.',
};

export const FORBIDDEN_MESSAGE: Message = {
  pt: 'Você não tem acesso a esta área.',
  en: 'You do not have access to this area.',
};

export const unauthenticated = () => new AppError(401, 'UNAUTHENTICATED', UNAUTHENTICATED_MESSAGE);

export const forbidden = () => new AppError(403, 'FORBIDDEN', FORBIDDEN_MESSAGE);

export const noStore: RequestHandler = (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
};

export const guarded = (requireAuth: RequestHandler, requireRole: RequestHandler): RequestHandler[] => [
  noStore,
  requireAuth,
  requireRole,
];

export function createRequireAuth(service: Pick<UserService, 'authenticate'>): RequestHandler {
  return async (req, _res, next) => {
    const token = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
    const context = await service.authenticate(token ?? '');
    if (!context) throw unauthenticated();
    contexts.set(req, context);
    enterOwner(context.user.id);
    next();
  };
}

export function ensureRole(req: Request, role: Role): void {
  if (!authOf(req).user.roles.includes(role)) throw forbidden();
}

export function createRequireRole(role: Role): RequestHandler {
  return (req, _res, next) => {
    ensureRole(req, role);
    next();
  };
}

export function actorOf(req: Request): Actor {
  return { actorId: authOf(req).user.id, ip: clientIp(req) };
}

export function authOf(req: Request): AuthContext {
  const context = contexts.get(req);
  if (!context) throw new Error('requireAuth must run before this handler');
  return context;
}
