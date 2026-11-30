import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { keyIdOf, spkiOf } from '../lib/ed25519.js';
import { MINUTE } from '../lib/time.js';
import {
  DEMO_CA_NAME,
  encodeCertificate,
  MAX_CERTIFICATE_VALIDITY,
  SIGNATURE_ENVIRONMENT,
  signedMessage,
} from '../modules/document-signing/document-signing.crypto.js';
import type { SignatureInput, SignatureRequests } from '../modules/document-signing/document-signing.model.js';

const BACKDATE = 5 * MINUTE;

export function ed25519PrivateKey(pkcs8Base64: string): KeyObject | null {
  try {
    const key = createPrivateKey({ key: Buffer.from(pkcs8Base64, 'base64'), format: 'der', type: 'pkcs8' });
    return key.asymmetricKeyType === 'ed25519' ? key : null;
  } catch {
    return null;
  }
}

export function newDemoCa() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey: spkiOf(publicKey).toString('base64'),
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  };
}

export class DemoCertificateAuthority {
  private readonly keyId: string;

  constructor(private readonly privateKey: KeyObject) {
    this.keyId = keyIdOf(createPublicKey(privateKey));
  }

  sign({ documentId, digest, signer }: SignatureRequests[number], now: Date): SignatureInput {
    const leaf = generateKeyPairSync('ed25519');
    const notBefore = now.getTime() - BACKDATE;
    const certificate = encodeCertificate(
      {
        v: 1,
        serial: randomBytes(16).toString('hex'),
        issuer: DEMO_CA_NAME,
        issuerKeyId: this.keyId,
        environment: SIGNATURE_ENVIRONMENT,
        subject: {
          commonName: signer.fullName,
          council: signer.council,
          registryNumber: signer.registryNumber,
          registryUf: signer.registryUf,
        },
        digest,
        publicKey: spkiOf(leaf.publicKey).toString('base64'),
        notBefore: new Date(notBefore).toISOString(),
        notAfter: new Date(notBefore + MAX_CERTIFICATE_VALIDITY).toISOString(),
      },
      this.privateKey,
    );
    return {
      documentId,
      signature: sign(null, signedMessage(digest), leaf.privateKey).toString('base64'),
      certificate,
      signedAt: now.toISOString(),
    };
  }
}
