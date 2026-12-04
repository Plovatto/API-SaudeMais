import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  exampleRestrictedResponse,
  forbiddenResponse,
  invalidKeyResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { labKeySecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { paginationQuery } from '../../lib/pagination.js';
import { idParams } from '../../lib/params.js';
import { MINUTE } from '../../lib/time.js';
import { clientOf, INTEGRATION_LIMIT } from '../../middleware/api-key.js';
import { guarded, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { LabIntegrationController } from './lab-integration.controller.js';
import {
  clientConflicts,
  clientNotFound,
  examNotFound,
  imagesNeedReport,
  imagesUnavailable,
  issuedInFuture,
  notEligible,
  resultConflicts,
} from './lab-integration.messages.js';
import {
  clientPageSchema,
  createClientSchema,
  createdClientSchema,
  imageUploadRequestSchema,
  imageUploadSchema,
  integrationClientSchema,
  resultInputSchema,
  resultReceiptSchema,
  worklistQuery,
  worklistSchema,
} from './lab-integration.model.js';

const clientsPath = '/api/admin/integration-clients';
const labPath = '/api/integrations/lab';
const labLimitNote = `Limit: ${INTEGRATION_LIMIT} requests per minute per key.`;

documentOperation({
  method: 'get',
  path: clientsPath,
  operationId: 'adminListIntegrationClients',
  tag: tags.administration.name,
  summary: 'List integrations',
  description:
    'Integration clients in alphabetical order, with the visible key prefix, the last use and the revocation. The full key and its hash are never returned. Limit: 120 requests per minute per IP.',
  query: paginationQuery,
  success: { status: 200, description: 'Page of integrations.', schema: clientPageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: clientsPath,
  operationId: 'adminCreateIntegrationClient',
  tag: tags.administration.name,
  summary: 'Create integration',
  description:
    'Creates an integration client and generates the API key for the `scope` (`slab_` for lab or `ssig_` for signature, 8 letters or digits of prefix, `_` and 43 characters of the 32-byte secret). The full key appears only in this response: the API stores only the SHA-256 hash. The creation is recorded in the audit log. Limit: 120 requests per minute per IP.',
  body: createClientSchema,
  success: { status: 201, description: 'Integration created, with the key.', schema: createdClientSchema },
  errors: { 403: exampleRestrictedResponse, 409: conflictResponse(clientConflicts.integration_clients_name_key) },
});

documentOperation({
  method: 'post',
  path: `${clientsPath}/{id}/revoke`,
  operationId: 'adminRevokeIntegrationClient',
  tag: tags.administration.name,
  summary: 'Revoke the key of an integration',
  description:
    'Revokes the key immediately: the next calls with it receive `INVALID_API_KEY`. Results already published remain stored. Revoking again changes nothing and returns the integration as it is. The revocation is recorded in the audit log. Limit: 120 requests per minute per IP.',
  params: idParams,
  success: { status: 200, description: 'Integration revoked.', schema: integrationClientSchema },
  errors: { 403: exampleRestrictedResponse, 404: notFoundResponse(clientNotFound) },
});

documentOperation({
  method: 'get',
  path: `${labPath}/worklist`,
  operationId: 'getLabWorklist',
  tag: tags.integrations.name,
  auth: labKeySecurity,
  summary: 'List the exams awaiting a result',
  description: `Exams of the day \`date\` (São Paulo time zone) that can receive a result and do not have one yet: confirmed ones whose time has already started, or completed ones. Cancelled exams, future exams and exams with a result are left out. Each exam comes with only the public code, the exam type code, the category (\`lab\` or \`imaging\`) and the start, without patient data, in time order. ${labLimitNote}`,
  query: worklistQuery,
  success: { status: 200, description: 'Exams awaiting a result.', schema: worklistSchema },
  errors: { 401: invalidKeyResponse },
});

documentOperation({
  method: 'post',
  path: `${labPath}/result-images`,
  operationId: 'requestLabResultImageUpload',
  tag: tags.integrations.name,
  auth: labKeySecurity,
  summary: 'Request the upload URL of an exam image',
  description: `Returns a pre-signed URL, valid for 10 minutes, to upload with \`PUT\` a PNG or JPEG image of up to 2 MB to object storage, and the \`objectKey\` that identifies the file. The exam must exist, be an imaging exam and be eligible for a result (\`NOT_ELIGIBLE\`, \`WRONG_RESULT_FORMAT\`). After the upload, publish the result with \`images\` (up to 4, with \`objectKey\`, \`contentType\`, \`sizeBytes\`, \`sha256\` and \`description\`); the API checks that each file was uploaded with the same type and size (\`IMAGE_NOT_UPLOADED\`), that it matches the declared \`sha256\` (\`IMAGE_CHECKSUM_MISMATCH\`) and that it is a well-formed PNG or JPEG of up to 8192 pixels per side and 16 million pixels (\`IMAGE_INVALID\`). The upload URL accepts only a body of exactly the declared \`sizeBytes\`. Without configured storage, it responds 503 (\`IMAGES_UNAVAILABLE\`). ${labLimitNote}`,
  body: imageUploadRequestSchema,
  success: { status: 200, description: 'Upload URL.', schema: imageUploadSchema },
  errors: {
    401: invalidKeyResponse,
    404: notFoundResponse(examNotFound),
    422: errorResponse(
      `Cancelled or future exam (\`${notEligible.code}\`) or an exam that is not an imaging exam (\`WRONG_RESULT_FORMAT\`).`,
      {
        message: imagesNeedReport.message,
        code: imagesNeedReport.code,
        fields: { [imagesNeedReport.field]: imagesNeedReport.message },
      },
    ),
    503: errorResponse('Image storage is not configured (`IMAGES_UNAVAILABLE`).', {
      message: imagesUnavailable,
      code: 'IMAGES_UNAVAILABLE',
    }),
  },
});

documentOperation({
  method: 'post',
  path: `${labPath}/results`,
  operationId: 'publishLabResult',
  tag: tags.integrations.name,
  auth: labKeySecurity,
  summary: 'Publish the result of an exam',
  description: `Publishes the result of the exam \`examCode\`, which must be confirmed with its time already started, or completed (\`NOT_ELIGIBLE\`). \`issuedAt\` accepts at most 5 minutes ahead of the API clock (\`ISSUED_IN_FUTURE\`). A lab exam receives \`items\`; an imaging exam receives \`report\` (\`WRONG_RESULT_FORMAT\`). The first publication creates version 1 (201). Resending with the same \`externalId\` and the same content as the current version changes nothing (200, \`unchanged\`). Different content with \`status\` \`amended\` creates a new version (200, \`amended\`); with \`final\`, it is rejected (\`RESULT_FINAL\`). \`amended\` on the first publication is rejected (\`RESULT_NOT_PUBLISHED\`). Another \`externalId\` for the same exam is rejected (\`RESULT_EXISTS\`), as is reusing an \`externalId\` on another exam (\`EXTERNAL_ID_TAKEN\`). Versions are immutable. Each new version completes the exam, records the \`result_received\` event, notifies the patient with the \`exam_result_available\` notification and is recorded in the audit log, without the result content. Simultaneous publications of the same exam are processed one at a time. ${labLimitNote}`,
  body: resultInputSchema,
  success: [
    { status: 201, description: 'Result created.', schema: resultReceiptSchema },
    { status: 200, description: 'Resubmission with no effect, or new version.', schema: resultReceiptSchema },
  ],
  errors: {
    401: invalidKeyResponse,
    404: notFoundResponse(examNotFound),
    409: conflictResponse(
      resultConflicts.final,
      resultConflicts.otherResult,
      resultConflicts.exam_results_client_external_id_key,
    ),
    422: errorResponse(
      `Cancelled or future exam (\`${notEligible.code}\`), wrong format for the exam type (\`WRONG_RESULT_FORMAT\`) or issue time in the future (\`${issuedInFuture.code}\`).`,
      {
        message: notEligible.message,
        code: notEligible.code,
        fields: { [notEligible.field]: notEligible.message },
      },
    ),
  },
});

interface LabIntegrationRouterDeps {
  controller: LabIntegrationController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  requireApiKey: RequestHandler;
}

export function createLabIntegrationRouter({
  controller,
  requireAuth,
  requireAdmin,
  requireApiKey,
}: LabIntegrationRouterDeps): Router {
  const adminLimit = limitRequests(120);
  const labLimit = limitRequests(INTEGRATION_LIMIT, MINUTE, {
    keyGenerator: (req) => clientOf(req),
  });
  const adminOnly = [adminLimit, ...guarded(requireAuth, requireAdmin)];
  const labOnly = [noStore, requireApiKey, labLimit];

  const router = Router();
  router.get(clientsPath, ...adminOnly, controller.clientPage);
  router.post(clientsPath, ...adminOnly, controller.createClient);
  router.post(`${clientsPath}/:id/revoke`, ...adminOnly, controller.revokeClient);
  router.get(`${labPath}/worklist`, ...labOnly, controller.worklist);
  router.post(`${labPath}/result-images`, ...labOnly, controller.requestImageUpload);
  router.post(`${labPath}/results`, ...labOnly, controller.publish);
  return router;
}
