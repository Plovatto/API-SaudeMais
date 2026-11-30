import type { RequestHandler } from 'express';
import { clientIp } from '../../lib/client-ip.js';
import { clientOf } from '../../middleware/api-key.js';
import { signatureInputSchema, signatureRequestsQuery } from './document-signing.model.js';
import type { DocumentSigningService } from './document-signing.service.js';

export function createDocumentSigningController(service: DocumentSigningService) {
  return {
    requests: (async (req, res) => {
      res.json(await service.requests(signatureRequestsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    submit: (async (req, res) => {
      const receipt = await service.submit(signatureInputSchema.parse(req.body), {
        clientId: clientOf(req),
        ip: clientIp(req),
      });
      res.status(receipt.outcome === 'signed' ? 201 : 200).json(receipt);
    }) satisfies RequestHandler,
  };
}

export type DocumentSigningController = ReturnType<typeof createDocumentSigningController>;
