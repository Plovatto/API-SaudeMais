import { Router, type RequestHandler } from 'express';
import {
  errorResponse,
  exampleRestrictedResponse,
  fieldErrorExample,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import type { FieldConflict } from '../../lib/app-error.js';
import { idParams } from '../../lib/params.js';
import { guarded } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { MAX_CLOSURE_DAYS, MAX_CLOSURE_REASON } from '../../database/schema/unit-closures.js';
import { scheduleMessages } from '../doctor-schedule/doctor-schedule.messages.js';
import type { UnitClosuresController } from './unit-closures.controller.js';
import { closureMessages, closureNotFound, MAX_CLOSURE_LEAD_DAYS } from './unit-closures.messages.js';
import {
  closurePageSchema,
  closuresQuery,
  createClosureSchema,
  createdClosuresSchema,
  doctorClosuresSchema,
  holidaysQuery,
  holidaysSchema,
  impactRequestSchema,
  impactSchema,
  importHolidaysSchema,
  MAX_DOCTOR_CLOSURES,
} from './unit-closures.model.js';

const adminPath = '/api/admin/unit-closures';
const holidaysPath = `${adminPath}/holidays`;
const doctorPath = '/api/doctor/closures';

const fieldError = (description: string, conflict: FieldConflict) => errorResponse(description, fieldErrorExample(conflict));

const draftRejected = fieldError(
  `Start in the past (\`PAST_DATE\`), more than ${MAX_CLOSURE_LEAD_DAYS} days ahead (\`DATE_TOO_FAR\`) or nonexistent unit (\`UNIT_NOT_FOUND\`).`,
  closureMessages.pastStart,
);

const draftRules = `The period runs from \`startsOn\` to \`endsOn\` (inclusive, in the São Paulo time zone), starts today or later, within ${MAX_CLOSURE_LEAD_DAYS} days, and lasts at most ${MAX_CLOSURE_DAYS} days. \`unitIds: null\` applies to all units.`;

documentOperation({
  method: 'get',
  path: adminPath,
  operationId: 'adminListUnitClosures',
  tag: tags.administration.name,
  summary: 'List unit closures',
  description:
    'Paginated list of unit closures (holidays, maintenance and others). `when=upcoming` returns the ongoing and future ones; `when=past`, those already ended. Limit: 120 requests per minute per IP.',
  query: closuresQuery,
  success: { status: 200, description: 'Page of closures.', schema: closurePageSchema },
  errors: { 403: forbiddenResponse },
});

documentOperation({
  method: 'post',
  path: `${adminPath}/impact`,
  operationId: 'adminPreviewUnitClosureImpact',
  tag: tags.administration.name,
  summary: 'Preview the impact of a closure',
  description: `Counts and lists, paginated, the pending and confirmed bookings that would be cancelled by a closure not yet created, from nearest to farthest. Changes nothing. ${draftRules} Limit: 60 requests per minute per IP.`,
  body: impactRequestSchema,
  success: { status: 200, description: 'Affected bookings.', schema: impactSchema },
  errors: { 403: forbiddenResponse, 422: draftRejected },
});

documentOperation({
  method: 'post',
  path: adminPath,
  operationId: 'adminCreateUnitClosure',
  tag: tags.administration.name,
  summary: 'Close units',
  description: `Creates one closure per chosen unit (or a single one for all). Closed days no longer have appointment and exam slots, and booking or rescheduling into them responds \`UNIT_CLOSED\`. With \`cancelAffected\` (default), cancels in the same transaction the pending and confirmed bookings of the units in the period, as cancelled by the administration and with the closure reason, notifying patients and doctors by notification and e-mail. Repeating the same request does not duplicate: it returns the existing closures and only cancels what is still active. ${draftRules} Reason of up to ${MAX_CLOSURE_REASON} characters, translated on read. Records \`unit_closure.created\` and, when it cancels, \`unit_closure.bookings_cancelled\` in the audit log. Limit: 30 requests per minute per IP.`,
  body: createClosureSchema,
  success: { status: 201, description: 'Closures of the request.', schema: createdClosuresSchema },
  errors: { 403: exampleRestrictedResponse, 422: draftRejected },
});

documentOperation({
  method: 'delete',
  path: `${adminPath}/{id}`,
  operationId: 'adminDeleteUnitClosure',
  tag: tags.administration.name,
  summary: 'Delete a closure',
  description:
    'Deletes a closure that has not started yet; the days have slots again. Bookings already cancelled stay cancelled. Records `unit_closure.deleted` in the audit log. Limit: 30 requests per minute per IP.',
  params: idParams,
  success: { status: 204, description: 'Closure deleted.' },
  errors: {
    403: exampleRestrictedResponse,
    404: notFoundResponse(closureNotFound),
    422: fieldError('The closure has already started (`CLOSURE_STARTED`).', closureMessages.started),
  },
});

documentOperation({
  method: 'get',
  path: holidaysPath,
  operationId: 'adminListNationalHolidays',
  tag: tags.administration.name,
  summary: 'List the national holidays of the year',
  description:
    'National holidays of Brazil in the requested year (the current or the next one), calculated on the server: the fixed-date ones and the ones that move with Easter. Carnival and Corpus Christi come as an optional day off (`optional`). Each one says whether a closure of all units already exists on the day (`registered`), whether it has passed (`past`) and how many active bookings it has. Limit: 120 requests per minute per IP.',
  query: holidaysQuery,
  success: { status: 200, description: 'Holidays of the year.', schema: holidaysSchema },
  errors: { 403: forbiddenResponse, 422: fieldError('Year out of range (`YEAR_OUT_OF_RANGE`).', closureMessages.yearOutOfRange) },
});

documentOperation({
  method: 'post',
  path: holidaysPath,
  operationId: 'adminImportNationalHolidays',
  tag: tags.administration.name,
  summary: 'Import national holidays',
  description:
    'Closes all units on the chosen national holidays, with the holiday name as the reason, in the request language. Follows the rules of `adminCreateUnitClosure`, including `cancelAffected` and repeating without duplicating. Records `unit_closure.created` for each new closure. Limit: 30 requests per minute per IP.',
  body: importHolidaysSchema,
  success: { status: 201, description: 'Closures created or already existing.', schema: createdClosuresSchema },
  errors: {
    403: exampleRestrictedResponse,
    422: fieldError(
      'Date that is not a future national holiday (`NOT_A_HOLIDAY`) or is from a year that is neither the current nor the next one (`YEAR_OUT_OF_RANGE`).',
      closureMessages.notAHoliday,
    ),
  },
});

documentOperation({
  method: 'get',
  path: doctorPath,
  operationId: 'listDoctorUnitClosures',
  tag: tags.doctor.name,
  summary: 'View the unit closures',
  description: `Up to ${MAX_DOCTOR_CLOSURES} ongoing or future closures of the logged-in doctor's unit, including those of all units, in date order. Closed days generate no slots. Limit: 120 requests per minute per IP.`,
  success: { status: 200, description: 'Closures of the unit.', schema: doctorClosuresSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(scheduleMessages.profileMissing) },
});

interface UnitClosuresRouterDeps {
  controller: UnitClosuresController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createUnitClosuresRouter({
  controller,
  requireAuth,
  requireAdmin,
  requireDoctor,
}: UnitClosuresRouterDeps): Router {
  const admin = (limit: number) => [limitRequests(limit), ...guarded(requireAuth, requireAdmin)];
  const router = Router();
  router.get(adminPath, ...admin(120), controller.page);
  router.post(`${adminPath}/impact`, ...admin(60), controller.impact);
  router.get(holidaysPath, ...admin(120), controller.holidays);
  router.post(holidaysPath, ...admin(30), controller.importHolidays);
  router.post(adminPath, ...admin(30), controller.create);
  router.delete(`${adminPath}/:id`, ...admin(30), controller.remove);
  router.get(doctorPath, limitRequests(120), ...guarded(requireAuth, requireDoctor), controller.ofDoctor);
  return router;
}
