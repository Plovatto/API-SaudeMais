import type { RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { actorOf, authOf } from '../../middleware/auth.js';
import {
  closuresQuery,
  createClosureSchema,
  holidaysQuery,
  impactRequestSchema,
  importHolidaysSchema,
} from './unit-closures.model.js';
import type { UnitClosuresService } from './unit-closures.service.js';

export function createUnitClosuresController(service: UnitClosuresService) {
  return {
    page: (async (req, res) => {
      res.json(await service.page(closuresQuery.parse(req.query)));
    }) satisfies RequestHandler,
    impact: (async (req, res) => {
      res.json(await service.impact(impactRequestSchema.parse(req.body)));
    }) satisfies RequestHandler,
    create: (async (req, res) => {
      res.status(201).json(await service.create(actorOf(req), createClosureSchema.parse(req.body)));
    }) satisfies RequestHandler,
    remove: (async (req, res) => {
      await service.remove(actorOf(req), idParams.parse(req.params).id);
      res.status(204).end();
    }) satisfies RequestHandler,
    holidays: (async (req, res) => {
      res.json(await service.holidays(holidaysQuery.parse(req.query).year));
    }) satisfies RequestHandler,
    importHolidays: (async (req, res) => {
      res.status(201).json(await service.importHolidays(actorOf(req), importHolidaysSchema.parse(req.body)));
    }) satisfies RequestHandler,
    ofDoctor: (async (req, res) => {
      res.json(await service.ofDoctor(authOf(req).user.id));
    }) satisfies RequestHandler,
  };
}

export type UnitClosuresController = ReturnType<typeof createUnitClosuresController>;
