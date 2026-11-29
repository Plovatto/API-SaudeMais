import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ed25519PublicKey, spkiOf } from '@/lib/ed25519.js';
import {
  canonicalJson,
  checkStoredSignature,
  documentDigest,
  readCertificate,
  type DigestSource,
} from '@/modules/document-signing/document-signing.crypto.js';
import type { SignatureRequests } from '@/modules/document-signing/document-signing.model.js';
import { SignatureVerifier } from '@/modules/document-signing/document-signing.verifier.js';
import { SignClient } from '@/sign-simulator/client.js';
import { DemoCertificateAuthority, ed25519PrivateKey, newDemoCa } from '@/sign-simulator/provider.js';
import { parseSignSimulatorConfig, simulateSigning, wantsNewCa } from '@/sign-simulator/simulator.js';
import { agendaHelpers } from './support/agenda.js';
import { slot } from './support/bookings.js';
import { captureLogger } from './support/capture-logger.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { createSignatureKey } from './support/lab.js';
import { as, createAdmin, signUp, START } from './support/users.js';

const ca = newDemoCa();
const caKey = ed25519PrivateKey(ca.privateKey);
if (!caKey) throw new Error('Invalid demo CA');
const authority = new DemoCertificateAuthority(caKey);
const trusted = [ed25519PublicKey(ca.publicKey)].filter((key) => key !== null);
const API_KEY = `ssig_7f3k2q9a_${'a'.repeat(43)}`;
const ENV = { SIGN_API_URL: 'https://api.saudemais.test', SIGN_API_KEY: API_KEY, SIGN_CA_PRIVATE_KEY: ca.privateKey };
const signer = { fullName: 'Dra. Helena Duarte', council: 'CRM', registryNumber: '123456', registryUf: 'SP' };
const source: DigestSource = {
  id: '01890000-0000-7000-8000-000000000001',
  verificationCode: 'DOC-7F3K2Q',
  kind: 'certificate',
  bookingId: '01890000-0000-7000-8000-000000000002',
  doctorId: '01890000-0000-7000-8000-000000000003',
  patientId: '01890000-0000-7000-8000-000000000004',
  issuedAt: START,
  payload: { startDate: '2026-11-20', days: 2, includeCid: false, cid: null, note: null },
  signer,
};
const digest = documentDigest(source);
const entry: SignatureRequests[number] = {
  documentId: source.id,
  kind: 'certificate',
  digest,
  digestAlgorithm: 'SHA-256',
  requestedAt: START.toISOString(),
  signer,
};

describe('signature crypto', () => {
  it('serializes canonical JSON with sorted keys and refuses non-integer numbers', () => {
    expect(canonicalJson({ b: [2, { d: null, c: 'x' }], a: true })).toBe('{"a":true,"b":[2,{"c":"x","d":null}]}');
    expect(() => canonicalJson({ value: 1.5 })).toThrow(TypeError);
    expect(documentDigest({ ...source, payload: { note: null, cid: null, includeCid: false, days: 2, startDate: '2026-11-20' } })).toBe(digest);
    expect(documentDigest({ ...source, signer: { ...signer, registryUf: 'RJ' } })).not.toBe(digest);
  });

  it('pins only Ed25519 public keys', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey;
    expect(ed25519PublicKey(ca.publicKey)?.asymmetricKeyType).toBe('ed25519');
    expect(ed25519PublicKey(spkiOf(rsa).toString('base64'))).toBeNull();
    expect(ed25519PublicKey('not base64')).toBeNull();
    expect(() => new SignatureVerifier(['x'])).toThrow(/Ed25519/);
  });

  it('reads certificates only from the pinned CA and with untouched content', () => {
    const { certificate } = authority.sign(entry, START);
    const [body = '', seal = ''] = certificate.split('.');
    const forged = Buffer.from(Buffer.from(body, 'base64url').toString('utf8').replace('Helena', 'Heleno')).toString('base64url');

    expect(readCertificate(certificate, trusted)?.body.subject.commonName).toBe('Dra. Helena Duarte');
    expect(readCertificate(`${forged}.${seal}`, trusted)).toBeNull();
    expect(readCertificate(certificate, [])).toBeNull();
    expect(readCertificate(`${body}=.${seal}`, trusted)).toBeNull();
  });

  it('checks a stored signature against the current digest, the signer and the signing time', () => {
    const { signature, certificate } = authority.sign(entry, START);
    const stored = { digest, signer, signature, certificate, signedAt: START };

    expect(checkStoredSignature(stored, digest, trusted)).toBe('valid');
    expect(checkStoredSignature(stored, '0'.repeat(64), trusted)).toBe('invalid');
    expect(checkStoredSignature(stored, digest, [])).toBe('unverifiable');
    const rotated = ed25519PublicKey(newDemoCa().publicKey);
    expect(checkStoredSignature(stored, digest, rotated ? [rotated] : [])).toBe('unverifiable');
    const forOther = authority.sign({ ...entry, digest: '0'.repeat(64) }, START);
    expect(checkStoredSignature({ ...stored, certificate: forOther.certificate }, digest, trusted)).toBe('invalid');
    expect(checkStoredSignature({ ...stored, signer: { ...signer, fullName: 'Outra' } }, digest, trusted)).toBe('invalid');
    expect(checkStoredSignature({ ...stored, signedAt: new Date(START.getTime() + 2 * 86_400_000) }, digest, trusted)).toBe(
      'invalid',
    );
  });
});

describe('parseSignSimulatorConfig', () => {
  it('reads the settings and the limit', () => {
    expect(parseSignSimulatorConfig(['--limit=5'], ENV)).toMatchObject({ apiUrl: ENV.SIGN_API_URL, apiKey: API_KEY, limit: 5 });
    expect(parseSignSimulatorConfig([], ENV).limit).toBe(50);
    expect(wantsNewCa(['--new-ca'])).toBe(true);
  });

  it('fails fast on missing or invalid settings', () => {
    expect(() => parseSignSimulatorConfig([], {})).toThrow(/SIGN_API_URL[\s\S]*SIGN_API_KEY[\s\S]*SIGN_CA_PRIVATE_KEY/);
    expect(() =>
      parseSignSimulatorConfig([], { ...ENV, SIGN_API_KEY: `slab_7f3k2q9a_${'a'.repeat(43)}`, SIGN_CA_PRIVATE_KEY: 'abc' }),
    ).toThrow(/SIGN_API_KEY: Use a key with the signature scope[\s\S]*SIGN_CA_PRIVATE_KEY: Use a base64 Ed25519/);
    expect(() => parseSignSimulatorConfig(['--limit=51'], ENV)).toThrow(/limit/);
    expect(() => parseSignSimulatorConfig(['--dry-run'], ENV)).toThrow(/dry-run/);
  });

  it('prints a new demo CA pair from the command line', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/sign-simulator.ts', '--new-ca'], {
      env: { ...process.env, SIGN_API_URL: '', SIGN_API_KEY: '', SIGN_CA_PRIVATE_KEY: '' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(0);
    const [publicLine = '', privateLine = ''] = run.stdout.trim().split('\n');
    expect(ed25519PublicKey(publicLine.replace('SIGNATURE_CA_PUBLIC_KEYS=', ''))).not.toBeNull();
    expect(ed25519PrivateKey(privateLine.replace('SIGN_CA_PRIVATE_KEY=', ''))).not.toBeNull();
  }, 60_000);

  it('exits with an error from the command line without the settings', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'src/scripts/sign-simulator.ts'], {
      env: { ...process.env, SIGN_API_URL: '', SIGN_API_KEY: '', SIGN_CA_PRIVATE_KEY: '' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stdout).toMatch(/Invalid signature simulator configuration.*SIGN_API_URL/);
  }, 60_000);
});

describe('simulateSigning', () => {
  const clock = { now: () => START };

  it('counts each outcome and logs only document ids', async () => {
    const other = { ...entry, documentId: '01890000-0000-7000-8000-000000000009' };
    const client = {
      requests: vi.fn().mockResolvedValueOnce([entry, other, entry]).mockResolvedValueOnce([]),
      submit: vi
        .fn()
        .mockResolvedValueOnce('signed')
        .mockResolvedValueOnce({ failed: 422, code: 'INVALID_SIGNATURE' })
        .mockResolvedValueOnce('unchanged'),
    };
    const { logger, lines } = captureLogger();

    const tally = await simulateSigning(parseSignSimulatorConfig(['--limit=3'], ENV), { client, clock, logger });

    expect(tally).toEqual({ signed: 1, unchanged: 1, failed: 1 });
    expect(client.requests.mock.calls).toEqual([[3, undefined], [3, entry.documentId]]);
    expect(lines.join('')).toContain(other.documentId);
    expect(lines.join('')).not.toContain('Helena');
  });
});

describe('sign simulator against the API', () => {
  let context: Clinic;
  let server: Server;
  let apiUrl: string;
  let key: string;

  beforeAll(async () => {
    context = await setupClinic({ signatureCaKeys: [ca.publicKey] });
    key = await createSignatureKey(context.app, await createAdmin(context, 'admin.simulador.assinatura@email.com'));
    server = context.app.listen(0);
    apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  const run = (privateKey = ca.privateKey) => {
    const config = parseSignSimulatorConfig([], { SIGN_API_URL: apiUrl, SIGN_API_KEY: key, SIGN_CA_PRIVATE_KEY: privateKey });
    return simulateSigning(config, { client: new SignClient(config), clock: context.clock, logger: captureLogger().logger });
  };

  it('signs the queue once, refuses a rogue CA and leaves nothing for a second run', async () => {
    const doctor = await createDoctor(context, 'simulador.medico@email.com', 'Dra. Simulada Teste', '700060');
    const patient = await signUp(context.app, 'simulador.paciente@email.com', 'Paula Simulada');
    const { started } = agendaHelpers(() => context);
    const party = { patient, doctor: doctor.token, owner: doctor.doctor };
    const codes: string[] = [];
    for (const [index, time] of ['11:00', '11:30'].entries()) {
      const appointment = await started(party, slot('2026-12-14', time), new Date(START.getTime() - (index + 1) * 1_800_000).toISOString());
      const response = await request(context.app)
        .post(`/api/doctor/appointments/${appointment.id}/documents`)
        .set(as(doctor.token))
        .send({ kind: 'certificate', content: { startDate: '2026-11-20', days: 1, includeCid: false } })
        .expect(201);
      codes.push((response.body as { verificationCode: string }).verificationCode);
    }

    expect(await run(newDemoCa().privateKey)).toEqual({ signed: 0, unchanged: 0, failed: 2 });
    expect(await run()).toEqual({ signed: 2, unchanged: 0, failed: 0 });
    expect(await run()).toEqual({ signed: 0, unchanged: 0, failed: 0 });
    for (const code of codes) {
      const verified = await request(context.app).get(`/api/documents/verify/${code}`).expect(200);
      expect(verified.body).toMatchObject({ signature: { status: 'valid', intact: true } });
    }
  }, 60_000);
});
