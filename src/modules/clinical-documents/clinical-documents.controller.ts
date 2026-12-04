import type { Response, RequestHandler } from 'express';
import { idParams } from '../../lib/params.js';
import { sendFile } from '../../lib/send-file.js';
import { actorOf } from '../../middleware/auth.js';
import { localeOf } from '../../middleware/locale.js';
import {
  codeParams,
  doctorDocumentsQuery,
  issueDocumentSchema,
  patientDocumentsQuery,
  revokeDocumentSchema,
} from './clinical-documents.model.js';
import type { ClinicalDocumentsService } from './clinical-documents.service.js';

const sendPdf = (res: Response, { fileName, pdf }: { fileName: string; pdf: Buffer }) =>
  sendFile(res, 'application/pdf', fileName, pdf);

export function createClinicalDocumentsController(service: ClinicalDocumentsService) {
  return {
    issue: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      const input = issueDocumentSchema.parse(req.body);
      res.status(201).json(await service.issue(id, actorOf(req), input, localeOf(req)));
    }) satisfies RequestHandler,
    appointmentDocuments: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      res.json(await service.appointmentDocuments(id, actorOf(req).actorId, doctorDocumentsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    revoke: (async (req, res) => {
      const { id } = idParams.parse(req.params);
      const { reason } = revokeDocumentSchema.parse(req.body);
      res.json(await service.revoke(id, actorOf(req), reason));
    }) satisfies RequestHandler,
    doctorPdf: (async (req, res) => {
      sendPdf(res, await service.doctorPdf(idParams.parse(req.params).id, actorOf(req), localeOf(req)));
    }) satisfies RequestHandler,
    patientDocuments: (async (req, res) => {
      res.json(await service.patientDocuments(actorOf(req).actorId, patientDocumentsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    patientPdf: (async (req, res) => {
      sendPdf(res, await service.patientPdf(idParams.parse(req.params).id, actorOf(req), localeOf(req)));
    }) satisfies RequestHandler,
    verify: (async (req, res) => {
      res.json(await service.verify(codeParams.parse(req.params).code));
    }) satisfies RequestHandler,
  };
}

export type ClinicalDocumentsController = ReturnType<typeof createClinicalDocumentsController>;
