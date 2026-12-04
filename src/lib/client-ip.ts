import { isIP, isIPv4 } from 'node:net';
import type { Request } from 'express';
import { ipKeyGenerator } from 'express-rate-limit';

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

const MAPPED_IPV4 = '::ffff:';

export function clientNetwork(req: Request, ipv6Prefix = 64): string | null {
  const ip = clientIp(req);
  if (!ip) return null;
  const plain = ip.startsWith(MAPPED_IPV4) && isIPv4(ip.slice(MAPPED_IPV4.length)) ? ip.slice(MAPPED_IPV4.length) : ip;
  return isIPv4(plain) ? `${plain.split('.').slice(0, 3).join('.')}.0/24` : ipKeyGenerator(plain, ipv6Prefix);
}

export const WIDE_IPV6_PREFIX = 48;

export const wideNetworkKey = (req: Request): string => clientNetwork(req, WIDE_IPV6_PREFIX) ?? 'unknown';
