import type { RequestHandler } from 'express';
import { sendFile } from '../../lib/send-file.js';
import { localeOf } from '../../middleware/locale.js';
import { exportMediaTypes, reportExportQuery, reportsQuery } from './admin-reports.model.js';
import type { AdminReportsService } from './admin-reports.service.js';

export function createAdminReportsController(service: AdminReportsService) {
  return {
    report: (async (req, res) => {
      res.json(await service.report(reportsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    insights: (async (req, res) => {
      res.json(await service.insights(reportsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    operations: (async (req, res) => {
      res.json(await service.operations(reportsQuery.parse(req.query)));
    }) satisfies RequestHandler,
    exportReport: (async (req, res) => {
      const query = reportExportQuery.parse(req.query);
      const { fileName, content } = await service.export(query, localeOf(req));
      sendFile(res, exportMediaTypes[query.format], fileName, content);
    }) satisfies RequestHandler,
  };
}
