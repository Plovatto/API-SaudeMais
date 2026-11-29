import type { RequestHandler } from 'express';
import { actorOf } from '../../middleware/auth.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import { encountersQuery, examsQuery } from './patient-chart.model.js';
import type { PatientChartService } from './patient-chart.service.js';

export function createPatientChartController(service: PatientChartService) {
  return {
    summary: (async (req, res) => {
      res.json(await service.summary(patientParams.parse(req.params).patientId, actorOf(req)));
    }) satisfies RequestHandler,
    encounters: (async (req, res) => {
      const { patientId } = patientParams.parse(req.params);
      res.json(await service.encounters(patientId, encountersQuery.parse(req.query), actorOf(req)));
    }) satisfies RequestHandler,
    exams: (async (req, res) => {
      const { patientId } = patientParams.parse(req.params);
      res.json(await service.exams(patientId, examsQuery.parse(req.query), actorOf(req)));
    }) satisfies RequestHandler,
  };
}

export type PatientChartController = ReturnType<typeof createPatientChartController>;
