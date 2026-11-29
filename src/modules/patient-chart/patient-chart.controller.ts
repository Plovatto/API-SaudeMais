import type { RequestHandler } from 'express';
import { actorOf } from '../../middleware/auth.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import { timelineQuery } from './patient-chart.model.js';
import type { PatientChartService } from './patient-chart.service.js';

export function createPatientChartController(service: PatientChartService) {
  return {
    summary: (async (req, res) => {
      res.json(await service.summary(patientParams.parse(req.params).patientId, actorOf(req)));
    }) satisfies RequestHandler,
    timeline: (async (req, res) => {
      const { patientId } = patientParams.parse(req.params);
      res.json(await service.timeline(patientId, timelineQuery.parse(req.query), actorOf(req)));
    }) satisfies RequestHandler,
  };
}

export type PatientChartController = ReturnType<typeof createPatientChartController>;
