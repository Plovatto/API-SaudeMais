import { Router, type RequestHandler } from 'express';
import { conflictResponse, errorResponse, invalidKeyResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { signatureKeySecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { MINUTE } from '../../lib/time.js';
import { clientOf, INTEGRATION_LIMIT } from '../../middleware/api-key.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { DEMO_CA_NAME } from './document-signing.crypto.js';
import type { DocumentSigningController } from './document-signing.controller.js';
import { requestNotFound, signatureConflicts, signatureRules, signingNotConfigured } from './document-signing.messages.js';
import {
  MAX_SIGNATURE_REQUESTS,
  signatureInputSchema,
  signatureReceiptSchema,
  signatureRequestsQuery,
  signatureRequestsSchema,
} from './document-signing.model.js';

const signaturePath = '/api/integrations/signature';
const limitNote = `Limit: ${INTEGRATION_LIMIT} requests per minute per key.`;

documentOperation({
  method: 'get',
  path: `${signaturePath}/requests`,
  operationId: 'getSignatureRequests',
  tag: tags.integrations.name,
  auth: signatureKeySecurity,
  summary: 'List the documents awaiting signature',
  description: `Up to ${MAX_SIGNATURE_REQUESTS} pending signature requests, from oldest to newest: issued prescriptions and certificates that have not been signed or revoked yet. Each request carries the \`documentId\`, the kind, the SHA-256 digest of the document and the doctor who must sign (name, council, registry number and state), with no patient data or content. ${limitNote}`,
  query: signatureRequestsQuery,
  success: { status: 200, description: 'Pending requests.', schema: signatureRequestsSchema },
  errors: { 401: invalidKeyResponse },
});

documentOperation({
  method: 'post',
  path: `${signaturePath}/signatures`,
  operationId: 'submitDocumentSignature',
  tag: tags.integrations.name,
  auth: signatureKeySecurity,
  summary: 'Submit the signature of a document',
  description: `Stores the Ed25519 signature of the digest of document \`documentId\` with the certificate issued by ${DEMO_CA_NAME}. Before accepting it, the API checks that the certificate was signed by the CA pinned in the configuration and is valid for at most 1 day (\`INVALID_CERTIFICATE\`), that the holder is the doctor who issued the document (\`SIGNER_MISMATCH\`), that \`signedAt\` falls within the certificate validity, no earlier than 5 minutes before the request and at most 5 minutes ahead of the API clock (\`SIGNED_AT_OUT_OF_RANGE\`), that the document has not changed since it was issued (\`DOCUMENT_ALTERED\`) and that the signature matches (\`INVALID_SIGNATURE\`). The first valid signature responds 201 and is recorded in the audit log as \`clinical_document.signed\`; a controlled-substance prescription is only released to the patient, with the \`document_issued\` notification, after it. Resubmitting the same signature and certificate changes nothing (200, \`unchanged\`); a different signature for an already signed document is refused (\`ALREADY_SIGNED\`), as is reusing a certificate (\`CERTIFICATE_REUSED\`) or signing a revoked document (\`DOCUMENT_REVOKED\`). Without the CA key configured, it responds 503 (\`SIGNING_NOT_CONFIGURED\`). Simultaneous submissions for the same document are processed one at a time. ${limitNote}`,
  body: signatureInputSchema,
  success: [
    { status: 201, description: 'Signature accepted.', schema: signatureReceiptSchema },
    { status: 200, description: 'Resubmission with no effect.', schema: signatureReceiptSchema },
  ],
  errors: {
    401: invalidKeyResponse,
    404: notFoundResponse(requestNotFound),
    409: conflictResponse(
      signatureConflicts.signed,
      signatureConflicts.cancelled,
      signatureConflicts.altered,
      signatureConflicts.document_signatures_certificate_serial_key,
    ),
    422: errorResponse(
      'Certificate not from the pinned CA (`INVALID_CERTIFICATE`), from another holder (`SIGNER_MISMATCH`), time outside the allowed range (`SIGNED_AT_OUT_OF_RANGE`) or signature that does not match (`INVALID_SIGNATURE`).',
      {
        message: signatureRules.signature.message,
        code: signatureRules.signature.code,
        fields: { [signatureRules.signature.field]: signatureRules.signature.message },
      },
    ),
    503: errorResponse('The CA public key is not configured (`SIGNING_NOT_CONFIGURED`).', {
      message: signingNotConfigured,
      code: 'SIGNING_NOT_CONFIGURED',
    }),
  },
});

interface DocumentSigningRouterDeps {
  controller: DocumentSigningController;
  requireApiKey: RequestHandler;
}

export function createDocumentSigningRouter({ controller, requireApiKey }: DocumentSigningRouterDeps): Router {
  const providerLimit = limitRequests(INTEGRATION_LIMIT, MINUTE, { keyGenerator: (req) => clientOf(req) });
  const providerOnly = [noStore, requireApiKey, providerLimit];

  const router = Router();
  router.get(`${signaturePath}/requests`, ...providerOnly, controller.requests);
  router.post(`${signaturePath}/signatures`, ...providerOnly, controller.submit);
  return router;
}
