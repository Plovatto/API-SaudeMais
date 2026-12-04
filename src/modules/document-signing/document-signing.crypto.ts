import { sign, verify, type KeyObject } from 'node:crypto';
import { z } from 'zod';
import {
  CERTIFICATE_PATTERN,
  MAX_CERTIFICATE_LENGTH,
  MAX_CERTIFICATE_ISSUER,
  MAX_CERTIFICATE_SUBJECT,
  SIGNATURE_PATTERN,
  type SignerSnapshot,
} from '../../database/schema/document-signatures.js';
import { ed25519PublicKey, keyIdOf, SPKI_PATTERN } from '../../lib/ed25519.js';
import { sha256Hex } from '../../lib/hash.js';
import { DAY } from '../../lib/time.js';

export const DEMO_CA_NAME = 'AC Demonstração Saúde+';
export const SIGNATURE_ENVIRONMENT = 'demonstration';
export const DIGEST_ALGORITHM = 'SHA-256';
export const SIGNATURE_ALGORITHM = 'Ed25519';
export const MAX_CERTIFICATE_VALIDITY = DAY;

const MESSAGE_PREFIX = 'saude-mais/clinical-document-signature/v1\n';
const CERTIFICATE_PREFIX = 'saude-mais/demo-ca-cert/v1\n';
const SIGNATURE_LENGTH = 64;
const certificatePattern = new RegExp(CERTIFICATE_PATTERN);
const signaturePattern = new RegExp(SIGNATURE_PATTERN);

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new TypeError('Canonical JSON only accepts safe integers');
    return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
  }
  throw new TypeError(`Canonical JSON does not accept ${typeof value}`);
}

export interface DigestSource {
  id: string;
  verificationCode: string;
  kind: string;
  bookingId: string;
  doctorId: string;
  patientId: string;
  issuedAt: Date;
  payload: unknown;
  signer: SignerSnapshot;
}

export function documentDigest({ issuedAt, ...source }: DigestSource): string {
  return sha256Hex(canonicalJson({ v: 1, ...source, issuedAt: issuedAt.toISOString() }));
}

export const signedMessage = (digest: string) => Buffer.from(`${MESSAGE_PREFIX}${digest}`, 'utf8');

const certificateMessage = (tbs: Buffer) => Buffer.concat([Buffer.from(CERTIFICATE_PREFIX, 'utf8'), tbs]);

const subjectText = (max: number) => z.string().min(1).max(max);

export const certificateSubjectSchema = z.strictObject({
  commonName: subjectText(120),
  council: subjectText(20),
  registryNumber: subjectText(20),
  registryUf: subjectText(2),
});

const certificateBodySchema = z.strictObject({
  v: z.literal(1),
  serial: z.string().regex(/^[0-9a-f]{32}$/),
  issuer: z.literal(DEMO_CA_NAME),
  issuerKeyId: z.string().regex(/^[0-9a-f]{32}$/),
  environment: z.literal(SIGNATURE_ENVIRONMENT),
  subject: certificateSubjectSchema,
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  publicKey: z.string().regex(SPKI_PATTERN),
  notBefore: z.iso.datetime(),
  notAfter: z.iso.datetime(),
});

export type CertificateBody = z.infer<typeof certificateBodySchema>;
export type CertificateSubject = z.infer<typeof certificateSubjectSchema>;

export interface Certificate {
  body: CertificateBody;
  publicKey: KeyObject;
  subjectLine: string;
}

export function encodeCertificate(body: CertificateBody, caPrivateKey: KeyObject): string {
  const tbs = Buffer.from(JSON.stringify(body), 'utf8');
  return `${tbs.toString('base64url')}.${sign(null, certificateMessage(tbs), caPrivateKey).toString('base64url')}`;
}

export function subjectLineOf({ commonName, council, registryNumber, registryUf }: CertificateSubject): string {
  return `CN=${commonName}:${council} ${registryNumber}/${registryUf}, OU=Certificado de demonstração, O=ICP-Brasil (demonstração), C=BR`.slice(
    0,
    MAX_CERTIFICATE_SUBJECT,
  );
}

const exactBase64Url = (text: string, length?: number) => {
  const bytes = Buffer.from(text, 'base64url');
  if (bytes.toString('base64url') !== text || (length !== undefined && bytes.length !== length)) return null;
  return bytes;
};

function certificateParts(certificate: string) {
  if (certificate.length > MAX_CERTIFICATE_LENGTH || !certificatePattern.test(certificate)) return null;
  const [tbsText = '', signatureText = ''] = certificate.split('.');
  const tbs = exactBase64Url(tbsText);
  const signature = exactBase64Url(signatureText, SIGNATURE_LENGTH);
  return tbs && signature ? { tbs, signature } : null;
}

const parseJson = (bytes: Buffer): unknown => {
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    return undefined;
  }
};

function issuerKeyIdOf(certificate: string): string | null {
  const parts = certificateParts(certificate);
  const keyId = parts && (parseJson(parts.tbs) as { issuerKeyId?: unknown } | undefined)?.issuerKeyId;
  return typeof keyId === 'string' ? keyId : null;
}

export function readCertificate(certificate: string, trusted: readonly KeyObject[]): Certificate | null {
  const parts = certificateParts(certificate);
  if (!parts) return null;
  const { tbs, signature } = parts;
  const issuerKey = trusted.find((key) => verify(null, certificateMessage(tbs), key, signature));
  if (!issuerKey) return null;
  const parsed = certificateBodySchema.safeParse(parseJson(tbs));
  if (!parsed.success || parsed.data.issuerKeyId !== keyIdOf(issuerKey)) return null;
  const publicKey = ed25519PublicKey(parsed.data.publicKey);
  const notBefore = Date.parse(parsed.data.notBefore);
  const notAfter = Date.parse(parsed.data.notAfter);
  if (!publicKey || notAfter <= notBefore || notAfter - notBefore > MAX_CERTIFICATE_VALIDITY) return null;
  return { body: parsed.data, publicKey, subjectLine: subjectLineOf(parsed.data.subject) };
}

export const certificateIssuer = (body: CertificateBody) => body.issuer.slice(0, MAX_CERTIFICATE_ISSUER);

export const isWithinValidity = ({ notBefore, notAfter }: CertificateBody, instant: Date) =>
  instant.getTime() >= Date.parse(notBefore) && instant.getTime() <= Date.parse(notAfter);

export const matchesSigner = (subject: CertificateSubject, signer: SignerSnapshot) =>
  subject.commonName === signer.fullName &&
  subject.council === signer.council &&
  subject.registryNumber === signer.registryNumber &&
  subject.registryUf === signer.registryUf;

export const matchesRequest = ({ subject, digest }: CertificateBody, signer: SignerSnapshot, requested: string) =>
  digest === requested && matchesSigner(subject, signer);

export function verifiesDigest(certificate: Certificate, digest: string, signature: string): boolean {
  if (!signaturePattern.test(signature)) return false;
  const bytes = Buffer.from(signature, 'base64');
  return bytes.length === SIGNATURE_LENGTH && verify(null, signedMessage(digest), certificate.publicKey, bytes);
}

export type SignatureCheck = 'valid' | 'invalid' | 'unverifiable';

export interface StoredSignature {
  digest: string;
  signer: SignerSnapshot;
  signature: string;
  certificate: string;
  signedAt: Date;
}

export function checkStoredSignature(
  stored: StoredSignature,
  currentDigest: string,
  trusted: readonly KeyObject[],
): SignatureCheck {
  if (stored.digest !== currentDigest) return 'invalid';
  const keyId = issuerKeyIdOf(stored.certificate);
  if (!trusted.some((key) => keyIdOf(key) === keyId)) return 'unverifiable';
  const certificate = readCertificate(stored.certificate, trusted);
  const valid =
    certificate !== null &&
    isWithinValidity(certificate.body, stored.signedAt) &&
    matchesRequest(certificate.body, stored.signer, stored.digest) &&
    verifiesDigest(certificate, stored.digest, stored.signature);
  return valid ? 'valid' : 'invalid';
}
