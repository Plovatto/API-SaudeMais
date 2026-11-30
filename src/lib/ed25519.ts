import { createHash, createPublicKey, type KeyObject } from 'node:crypto';

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');
const ED25519_SPKI_LENGTH = 44;

export const SPKI_PATTERN = /^[A-Za-z0-9+/]{59}=$/;

export const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export const spkiOf = (key: KeyObject) => key.export({ format: 'der', type: 'spki' });

export const keyIdOf = (key: KeyObject) => sha256(spkiOf(key)).slice(0, 32);

export function ed25519PublicKey(spkiBase64: string): KeyObject | null {
  if (!SPKI_PATTERN.test(spkiBase64)) return null;
  const der = Buffer.from(spkiBase64, 'base64');
  if (der.length !== ED25519_SPKI_LENGTH || !der.subarray(0, ED25519_SPKI_PREFIX.length).equals(ED25519_SPKI_PREFIX)) {
    return null;
  }
  try {
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}
