import { Router, type RequestHandler } from 'express';
import { forbiddenResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { guarded } from '../../middleware/auth.js';
import { localeOf } from '../../middleware/locale.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import {
  adminInsightsSchema,
  adminOperationsSchema,
  adminReportSchema,
  DEFAULT_REPORT_DAYS,
  exportMediaTypes,
  LATEST_COMMENTS,
  MAX_REPORT_DAYS,
  TOP_DOCTORS,
  reportExportQuery,
  reportsQuery,
} from './admin-reports.model.js';
import type { AdminReportsService } from './admin-reports.service.js';

documentOperation({
  method: 'get',
  path: '/api/admin/reports',
  operationId: 'getAdminReports',
  tag: tags.administration.name,
  summary: 'View the reports',
  description: `Totals of appointments and exams that start in the period, by current status, with cancellations by author, no-show rate, chart series and the most requested specialties and exams. Days follow São Paulo time; without dates, the last ${DEFAULT_REPORT_DAYS} days up to today apply, and the period is at most ${MAX_REPORT_DAYS} days. Numbers only: no personal data, notes, reasons or results. Limit: 30 requests per minute per IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Report for the period.', schema: adminReportSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/insights',
  operationId: 'getAdminReportInsights',
  tag: tags.administration.name,
  summary: 'View the usage indicators',
  description: `Complements \`GET /api/admin/reports\` with the same periods and rules: a heatmap of the busiest times (ISO weekday and start hour in São Paulo time, without cancelled or expired bookings), booking lead time in bands with the median, the ${TOP_DOCTORS} doctors with the most appointments, all units with bookings, all specialties with appointments and their outcomes, new accounts per interval, reschedules, the overall schedule occupancy and the satisfaction trend per interval. Everything is read at the same database instant. Numbers and names of doctors, units and specialties only, without patient data. Limit: 30 requests per minute per IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Indicators for the period.', schema: adminInsightsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/operations',
  operationId: 'getAdminReportOperations',
  tag: tags.administration.name,
  summary: 'View the operational indicators',
  description: `Complements \`GET /api/admin/reports\` with the same periods and rules: per doctor and per unit, the schedule occupancy (booked appointments over slots offered by the current weekly schedule, within the unit hours and excluding days off), no-shows and no-show rate, late cancellations and the satisfaction of the ratings (average, total, distribution from 1 to 5 and most selected tags); the average lead time by kind; the overall satisfaction; and the ${LATEST_COMMENTS} most recent comments with doctor, unit, month and score, translated to the request language when needed. Everything is read at the same database instant. Never identifies the patient. Limit: 30 requests per minute per IP.`,
  query: reportsQuery,
  success: { status: 200, description: 'Operational indicators for the period.', schema: adminOperationsSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'get',
  path: '/api/admin/reports/export',
  operationId: 'exportAdminReport',
  tag: tags.administration.name,
  summary: 'Export the reports',
  description: `Generates the same report as \`GET /api/admin/reports\`, with the same periods and rules, as a downloadable file: \`pdf\` for printing (summary of appointments and exams, series per day or week and the most requested specialties and exams, doctors and units, occupancy and no-shows per doctor and per unit, average lead time by kind, satisfaction per doctor and per unit and most recent comments) or \`xlsx\` to open in a spreadsheet (the same sections, with real numbers, dates and percentages). Titles, labels, file name and date and number formats follow the request language (\`Accept-Language\`); names of units, specialties and exams come in the reviewed translation of that language when one exists, and doctor names come as registered. Responds as an attachment (\`Content-Disposition: attachment; filename=report_<start>_to_<end>.<format>\`, or \`relatorio_<start>_a_<end>.<format>\` in Portuguese). Numbers, names of doctors and units and rating comments only, without identifying patients. Limit: 20 files per minute per IP.`,
  query: reportExportQuery,
  success: {
    status: 200,
    description: 'Report in the requested format.',
    file: {
      mediaTypes: [exportMediaTypes.pdf, exportMediaTypes.xlsx],
      disposition:
        'Always `attachment`, named `report_<first day>_to_<last day>.<pdf or xlsx>` (in Portuguese, `relatorio_<first day>_a_<last day>.<pdf or xlsx>`).',
      example: 'attachment; filename=report_2026-10-22_to_2026-11-20.pdf',
    },
  },
  errors: { 403: forbiddenResponse },
});

interface AdminReportsRouterDeps {
  service: AdminReportsService;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminReportsRouter({ service, requireAuth, requireAdmin }: AdminReportsRouterDeps): Router {
  const reportsLimit = limitRequests(30);
  const report: RequestHandler = async (req, res) => {
    res.json(await service.report(reportsQuery.parse(req.query)));
  };
  const insights: RequestHandler = async (req, res) => {
    res.json(await service.insights(reportsQuery.parse(req.query)));
  };
  const operations: RequestHandler = async (req, res) => {
    res.json(await service.operations(reportsQuery.parse(req.query)));
  };
  const exportLimit = limitRequests(20);
  const exportReport: RequestHandler = async (req, res) => {
    const { fileName, content } = await service.export(reportExportQuery.parse(req.query), localeOf(req));
    res.attachment(fileName).send(content);
  };
  const router = Router();
  router.get('/api/admin/reports', reportsLimit, ...guarded(requireAuth, requireAdmin), report);
  router.get('/api/admin/reports/insights', reportsLimit, ...guarded(requireAuth, requireAdmin), insights);
  router.get('/api/admin/reports/operations', reportsLimit, ...guarded(requireAuth, requireAdmin), operations);
  router.get('/api/admin/reports/export', exportLimit, ...guarded(requireAuth, requireAdmin), exportReport);
  return router;
}
