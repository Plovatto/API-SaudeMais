import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientNetwork } from '@/lib/client-ip.js';

const from = (ip: string | undefined) => ({ ip }) as Request;

describe('clientNetwork', () => {
  it.each([
    ['an IPv4 address', '203.0.113.77', '203.0.113.0/24'],
    ['an IPv4 address mapped into IPv6', '::ffff:203.0.113.77', '203.0.113.0/24'],
    ['an IPv6 address', '2001:db8:1234:5678:9abc:def0:1234:5678', '2001:db8:1234:5678::/64'],
  ])('groups %s by its network', (_case, ip, network) => {
    expect(clientNetwork(from(ip))).toBe(network);
  });

  it('has no network without a valid address', () => {
    expect(clientNetwork(from(undefined))).toBeNull();
    expect(clientNetwork(from('not-an-ip'))).toBeNull();
  });
});
