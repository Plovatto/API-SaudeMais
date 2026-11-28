import { isIP } from 'node:net';
import type { Request } from 'express';

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

export function clientInfo(req: Request): ClientInfo {
  return { ip: clientIp(req), userAgent: req.get('user-agent')?.slice(0, 512) ?? null };
}

export function clientIp(req: Request): string | null {
  return req.ip && isIP(req.ip) ? req.ip : null;
}
