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
const limitNote = `Limite: ${INTEGRATION_LIMIT} requisições por minuto por chave.`;

documentOperation({
  method: 'get',
  path: `${signaturePath}/requests`,
  operationId: 'getSignatureRequests',
  tag: tags.integrations.name,
  auth: signatureKeySecurity,
  summary: 'Ver os documentos que aguardam assinatura',
  description: `Até ${MAX_SIGNATURE_REQUESTS} pedidos de assinatura pendentes, do mais antigo para o mais novo: receitas e atestados emitidos que ainda não foram assinados nem revogados. Cada pedido traz o \`documentId\`, o tipo, o resumo SHA-256 do documento e o médico que precisa assinar (nome, conselho, registro e UF), sem dados do paciente nem o conteúdo. ${limitNote}`,
  query: signatureRequestsQuery,
  success: { status: 200, description: 'Pedidos pendentes.', schema: signatureRequestsSchema },
  errors: { 401: invalidKeyResponse },
});

documentOperation({
  method: 'post',
  path: `${signaturePath}/signatures`,
  operationId: 'submitDocumentSignature',
  tag: tags.integrations.name,
  auth: signatureKeySecurity,
  summary: 'Enviar a assinatura de um documento',
  description: `Grava a assinatura Ed25519 do resumo do documento \`documentId\` com o certificado emitido pela ${DEMO_CA_NAME}. Antes de aceitar, a API confere que o certificado foi assinado pela AC fixada na configuração e vale por no máximo 1 dia (\`INVALID_CERTIFICATE\`), que o titular é o médico que emitiu o documento (\`SIGNER_MISMATCH\`), que \`signedAt\` cai na validade do certificado, não antes de 5 minutos do pedido e no máximo 5 minutos à frente do relógio da API (\`SIGNED_AT_OUT_OF_RANGE\`), que o documento não mudou desde a emissão (\`DOCUMENT_ALTERED\`) e que a assinatura confere (\`INVALID_SIGNATURE\`). A primeira assinatura válida responde 201 e fica na auditoria como \`clinical_document.signed\`; receita de controle especial só é liberada ao paciente, com a notificação \`document_issued\`, depois dela. Reenviar a mesma assinatura e o mesmo certificado não muda nada (200, \`unchanged\`); outra assinatura para um documento já assinado é recusada (\`ALREADY_SIGNED\`), assim como reaproveitar um certificado (\`CERTIFICATE_REUSED\`) ou assinar um documento revogado (\`DOCUMENT_REVOKED\`). Sem a chave da AC configurada, responde 503 (\`SIGNING_NOT_CONFIGURED\`). Envios simultâneos do mesmo documento são feitos um de cada vez. ${limitNote}`,
  body: signatureInputSchema,
  success: [
    { status: 201, description: 'Assinatura aceita.', schema: signatureReceiptSchema },
    { status: 200, description: 'Reenvio sem efeito.', schema: signatureReceiptSchema },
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
      'Certificado fora da AC fixada (`INVALID_CERTIFICATE`), de outro titular (`SIGNER_MISMATCH`), horário fora do intervalo (`SIGNED_AT_OUT_OF_RANGE`) ou assinatura que não confere (`INVALID_SIGNATURE`).',
      {
        message: signatureRules.signature.message,
        code: signatureRules.signature.code,
        fields: { [signatureRules.signature.field]: signatureRules.signature.message },
      },
    ),
    503: errorResponse('A chave pública da AC não está configurada (`SIGNING_NOT_CONFIGURED`).', {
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
