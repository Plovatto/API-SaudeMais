import { parseArgs } from 'node:util';
import type { Logger } from 'pino';
import { z } from 'zod';
import type { Clock } from '../lib/clock.js';
import { parseConfig } from '../lib/simulator-config.js';
import { MAX_SIGNATURE_REQUESTS } from '../modules/document-signing/document-signing.model.js';
import type { SignClient } from './client.js';
import { DemoCertificateAuthority, ed25519PrivateKey } from './provider.js';

const configSchema = z.object({
  SIGN_API_URL: z.url({ protocol: /^https?$/, error: 'Set the API base URL, like https://api.example.com' }),
  SIGN_API_KEY: z.string({ error: 'Set the signature key created in Admin > Integrações' }).startsWith('ssig_', {
    error: 'Use a key with the signature scope created in Admin > Integrações, which starts with ssig_',
  }),
  SIGN_CA_PRIVATE_KEY: z
    .string({ error: 'Set the demo CA private key printed by npm run sign:simulate -- --new-ca' })
    .transform((value, context) => {
      const key = ed25519PrivateKey(value);
      if (!key) context.addIssue({ code: 'custom', message: 'Use a base64 Ed25519 private key (PKCS#8 DER)' });
      return key ?? z.NEVER;
    }),
  limit: z.coerce
    .number({ error: 'Use a whole number' })
    .int()
    .min(1)
    .max(MAX_SIGNATURE_REQUESTS)
    .default(MAX_SIGNATURE_REQUESTS),
});

export interface SignSimulatorConfig {
  apiUrl: string;
  apiKey: string;
  authority: DemoCertificateAuthority;
  limit: number;
}

export const wantsNewCa = (args: string[]) => args.includes('--new-ca');

export function parseSignSimulatorConfig(args: string[], env: Record<string, string | undefined>): SignSimulatorConfig {
  const { values } = parseArgs({ args, options: { limit: { type: 'string' } }, strict: true });
  const { SIGN_API_URL, SIGN_API_KEY, SIGN_CA_PRIVATE_KEY, limit } = parseConfig(
    configSchema,
    {
      SIGN_API_URL: env.SIGN_API_URL || undefined,
      SIGN_API_KEY: env.SIGN_API_KEY || undefined,
      SIGN_CA_PRIVATE_KEY: env.SIGN_CA_PRIVATE_KEY || undefined,
      limit: values.limit,
    },
    'signature simulator',
  );
  return {
    apiUrl: SIGN_API_URL,
    apiKey: SIGN_API_KEY,
    authority: new DemoCertificateAuthority(SIGN_CA_PRIVATE_KEY),
    limit,
  };
}

interface SignSimulatorDeps {
  client: Pick<SignClient, 'requests' | 'submit'>;
  clock: Clock;
  logger: Logger;
}

export async function simulateSigning(
  { authority, limit }: SignSimulatorConfig,
  { client, clock, logger }: SignSimulatorDeps,
) {
  const tally = { signed: 0, unchanged: 0, failed: 0 };
  let total = 0;
  let after: string | undefined;
  for (;;) {
    const requests = await client.requests(limit, after);
    total += requests.length;
    for (const request of requests) {
      const outcome = await client.submit(authority.sign(request, clock.now()));
      if (typeof outcome === 'string') {
        tally[outcome] += 1;
        continue;
      }
      logger.warn({ documentId: request.documentId, ...outcome }, 'Signature was not accepted');
      tally.failed += 1;
    }
    after = requests.at(-1)?.documentId;
    if (requests.length < limit || !after) break;
  }
  logger.info({ requests: total, ...tally }, 'Signature simulation finished');
  return tally;
}
