import type { Request, RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { actorOf, authOf, ensureRole } from '../../middleware/auth.js';
import { assistantAreaQuery, sendAssistantMessageSchema, type AssistantArea } from './assistant.model.js';
import type { AssistantService } from './assistant.service.js';

function areaOf(req: Request): AssistantArea {
  const area = assistantAreaQuery.parse(req.query);
  ensureRole(req, area.role);
  return area;
}

export function createAssistantController(service: AssistantService) {
  const resolve =
    (resolution: 'confirmed' | 'cancelled'): RequestHandler =>
    async (req, res) => {
      const { id } = idParams.parse(req.params);
      const { user } = authOf(req);
      res.json(await service.resolve({ id: user.id, roles: user.roles, ip: actorOf(req).ip }, id, resolution));
    };
  return {
    state: (async (req, res) => {
      res.json(await service.state(authOf(req).user.id, areaOf(req)));
    }) satisfies RequestHandler,
    consent: (async (req, res) => {
      await service.consent(authOf(req).user.id);
      res.status(204).end();
    }) satisfies RequestHandler,
    send: (async (req, res) => {
      const input = sendAssistantMessageSchema.parse(req.body);
      ensureRole(req, input.role);
      res.json(await service.send({ id: authOf(req).user.id, ip: actorOf(req).ip }, input));
    }) satisfies RequestHandler,
    confirm: resolve('confirmed'),
    cancel: resolve('cancelled'),
    reset: (async (req, res) => {
      await service.reset(authOf(req).user.id, areaOf(req));
      res.status(204).end();
    }) satisfies RequestHandler,
  };
}

export type AssistantController = ReturnType<typeof createAssistantController>;
