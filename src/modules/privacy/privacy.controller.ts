import type { RequestHandler } from 'express';
import { sendFile } from '../../lib/send-file.js';
import { actorOf, authOf } from '../../middleware/auth.js';
import { deletionRequestSchema } from './privacy.model.js';
import type { PrivacyService } from './privacy.service.js';

export function createPrivacyController(service: PrivacyService) {
  return {
    consents: (async (req, res) => {
      res.json(await service.consents(authOf(req).user.id));
    }) satisfies RequestHandler,
    exportData: (async (req, res) => {
      const { fileName, document } = await service.exportData(actorOf(req));
      sendFile(res, 'application/json', fileName, JSON.stringify(document, null, 2));
    }) satisfies RequestHandler,
    deleteAccount: (async (req, res) => {
      const input = deletionRequestSchema.parse(req.body);
      await service.deleteAccount(actorOf(req), input);
      res.status(204).end();
    }) satisfies RequestHandler,
  };
}

export type PrivacyController = ReturnType<typeof createPrivacyController>;
