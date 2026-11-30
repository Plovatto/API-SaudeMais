import type { RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { actorOf, authOf } from '../../middleware/auth.js';
import { addendumInput, updateClinicalNoteSchema } from './visit-records.model.js';
import type { VisitRecordsService } from './visit-records.service.js';

export function createVisitRecordsController(service: VisitRecordsService) {
  return {
    record: (async (req, res) => {
      res.json(await service.record(idParams.parse(req.params).id, actorOf(req)));
    }) satisfies RequestHandler,
    updateNote: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      res.json(await service.updateNote(id, actorOf(req), updateClinicalNoteSchema.parse(req.body)));
    }) satisfies RequestHandler,
    history: (async (req, res) => {
      res.json(await service.history(idParams.parse(req.params).id, actorOf(req)));
    }) satisfies RequestHandler,
    addAddendum: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      res.status(201).json(await service.addAddendum(id, actorOf(req), addendumInput.parse(req.body)));
    }) satisfies RequestHandler,
    carePlan: (async (req, res) => {
      res.json(await service.carePlan(authOf(req).user.id));
    }) satisfies RequestHandler,
  };
}

export type VisitRecordsController = ReturnType<typeof createVisitRecordsController>;
