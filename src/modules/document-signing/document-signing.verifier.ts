import type { KeyObject } from 'node:crypto';
import { ed25519PublicKey } from '../../lib/ed25519.js';
import { isoOrNull } from '../../lib/time.js';
import { checkStoredSignature, documentDigest, SIGNATURE_ENVIRONMENT } from './document-signing.crypto.js';
import type { SignatureCheckView, SignatureSummary } from './document-signing.model.js';
import type { DocumentFacts, SignatureRecord } from './document-signing.repository.js';

const certificateOf = ({ certificateSubject, certificateIssuer, certificateSerial }: SignatureRecord) =>
  certificateSubject && certificateIssuer && certificateSerial
    ? { subject: certificateSubject, issuer: certificateIssuer, serial: certificateSerial }
    : null;

export function signatureSummaryOf(record: SignatureRecord | null): SignatureSummary {
  if (!record) return { status: 'unsigned', signedAt: null, certificate: null };
  if (record.signature) return { status: 'signed', signedAt: isoOrNull(record.signedAt), certificate: certificateOf(record) };
  return { status: record.cancelledAt ? 'cancelled' : 'pending', signedAt: null, certificate: null };
}

export class SignatureVerifier {
  readonly trusted: readonly KeyObject[];

  constructor(publicKeys: readonly string[]) {
    this.trusted = publicKeys.map((key) => {
      const parsed = ed25519PublicKey(key);
      if (!parsed) throw new Error('Signature CA keys must be base64 Ed25519 public keys');
      return parsed;
    });
  }

  get configured(): boolean {
    return this.trusted.length > 0;
  }

  check(record: SignatureRecord | null, facts: DocumentFacts): SignatureCheckView {
    const none = { intact: null, signedAt: null, certificate: null, environment: null };
    const summary = signatureSummaryOf(record);
    const { signature, certificate, signedAt } = record ?? {};
    if (!record || !signature || !certificate || !signedAt) {
      return { ...none, status: summary.status === 'signed' ? 'invalid' : summary.status };
    }
    const currentDigest = documentDigest({ ...facts, signer: record.signer });
    return {
      status: checkStoredSignature(
        { digest: record.digest, signer: record.signer, signature, certificate, signedAt },
        currentDigest,
        this.trusted,
      ),
      intact: currentDigest === record.digest,
      signedAt: summary.signedAt,
      certificate: summary.certificate,
      environment: SIGNATURE_ENVIRONMENT,
    };
  }
}
