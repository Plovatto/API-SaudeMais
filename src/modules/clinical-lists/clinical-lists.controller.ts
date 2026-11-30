import type { Request, RequestHandler } from 'express';
import type { EntrySource } from '../../database/schema/clinical-lists.js';
import { idParams } from '../../lib/params.js';
import { actorOf } from '../../middleware/auth.js';
import { patientParams } from '../exam-results/exam-results.model.js';
import {
  allergyInput,
  allergyListQuery,
  allergyStatusInput,
  allergyUpdate,
  entryParams,
  medicationInput,
  medicationListQuery,
  medicationUpdate,
  problemInput,
  problemListQuery,
  problemUpdate,
} from './clinical-lists.model.js';
import type { ClinicalListsService, Writer } from './clinical-lists.service.js';

type Kind = 'allergy' | 'medication' | 'problem';

const doctorWriter = (req: Request): Writer => ({
  actor: actorOf(req),
  patientId: ('id' in req.params ? entryParams : patientParams).parse(req.params).patientId,
  source: 'doctor',
});

const patientWriter = (req: Request): Writer => {
  const actor = actorOf(req);
  return { actor, patientId: actor.actorId, source: 'patient' };
};

const writers: Record<EntrySource, (req: Request) => Writer> = { doctor: doctorWriter, patient: patientWriter };

const entryId = (req: Request, source: EntrySource) =>
  source === 'doctor' ? entryParams.parse(req.params).id : idParams.parse(req.params).id;

export function createClinicalListsController(service: ClinicalListsService) {
  const removal = (source: EntrySource, kind: Kind): RequestHandler =>
    async (req, res) => {
      const writer = writers[source](req);
      await service.remove(writer, kind, entryId(req, source));
      res.status(204).end();
    };
  const writes = (source: EntrySource) => ({
    addAllergy: (async (req, res) => {
      const writer = writers[source](req);
      res.status(201).json(await service.addAllergy(writer, allergyInput.parse(req.body)));
    }) satisfies RequestHandler,
    updateAllergy: (async (req, res) => {
      const writer = writers[source](req);
      res.json(await service.updateAllergy(writer, entryId(req, source), allergyUpdate.parse(req.body)));
    }) satisfies RequestHandler,
    removeAllergy: removal(source, 'allergy'),
    allergyStatus: (async (req, res) => {
      const writer = writers[source](req);
      res.json(await service.setAllergyStatus(writer, allergyStatusInput.parse(req.body)));
    }) satisfies RequestHandler,
    addMedication: (async (req, res) => {
      const writer = writers[source](req);
      res.status(201).json(await service.addMedication(writer, medicationInput.parse(req.body)));
    }) satisfies RequestHandler,
    updateMedication: (async (req, res) => {
      const writer = writers[source](req);
      res.json(await service.updateMedication(writer, entryId(req, source), medicationUpdate.parse(req.body)));
    }) satisfies RequestHandler,
    removeMedication: removal(source, 'medication'),
  });
  return {
    doctor: {
      ...writes('doctor'),
      summary: (async (req, res) => {
        res.json(await service.summary(patientParams.parse(req.params).patientId, actorOf(req)));
      }) satisfies RequestHandler,
      allergies: (async (req, res) => {
        const { patientId } = patientParams.parse(req.params);
        res.json(await service.allergies(patientId, allergyListQuery.parse(req.query), actorOf(req)));
      }) satisfies RequestHandler,
      problems: (async (req, res) => {
        const { patientId } = patientParams.parse(req.params);
        res.json(await service.problems(patientId, problemListQuery.parse(req.query), actorOf(req)));
      }) satisfies RequestHandler,
      medications: (async (req, res) => {
        const { patientId } = patientParams.parse(req.params);
        res.json(await service.medications(patientId, medicationListQuery.parse(req.query), actorOf(req)));
      }) satisfies RequestHandler,
      confirmAllergy: (async (req, res) => {
        const writer = doctorWriter(req);
        res.json(await service.confirmAllergy(writer, entryParams.parse(req.params).id));
      }) satisfies RequestHandler,
      confirmMedication: (async (req, res) => {
        const writer = doctorWriter(req);
        res.json(await service.confirmMedication(writer, entryParams.parse(req.params).id));
      }) satisfies RequestHandler,
      addProblem: (async (req, res) => {
        const writer = doctorWriter(req);
        res.status(201).json(await service.addProblem(writer, problemInput.parse(req.body)));
      }) satisfies RequestHandler,
      updateProblem: (async (req, res) => {
        const writer = doctorWriter(req);
        res.json(await service.updateProblem(writer, entryParams.parse(req.params).id, problemUpdate.parse(req.body)));
      }) satisfies RequestHandler,
      removeProblem: removal('doctor', 'problem'),
    },
    patient: {
      ...writes('patient'),
      health: (async (req, res) => {
        res.json(await service.health(actorOf(req).actorId));
      }) satisfies RequestHandler,
    },
  };
}

export type ClinicalListsController = ReturnType<typeof createClinicalListsController>;
