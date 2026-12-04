import type { ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { idParams } from '../../lib/params.js';
import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { MAX_ACTIVE_CATALOG_ITEMS, MAX_ACTIVE_LIMIT } from '../../database/schema/catalog.js';
import {
  conflictResponse,
  errorResponse,
  exampleRestrictedResponse,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation, type OperationDoc } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { CatalogController } from './catalog.controller.js';
import {
  CATALOG_LIMIT_CODE,
  capacityInUse,
  catalogLimitMessages,
  councilInUse,
  examTypeInactive,
  inUse,
  notFoundMessages,
  uniqueConflicts,
  type CatalogEntity,
} from './catalog.messages.js';
import {
  adminExamTypeSchema,
  adminSpecialtySchema,
  adminUnitSchema,
  catalogPageQuery,
  createExamTypeSchema,
  createSpecialtySchema,
  createUnitSchema,
  examOfferSchema,
  examTypePageSchema,
  examTypeSchema,
  inReaderLanguage,
  offerParams,
  policyInputSchema,
  policySchema,
  saveOfferSchema,
  specialtyPageSchema,
  specialtySchema,
  unitPageSchema,
  unitSchema,
  unitsQuery,
  updateExamTypeSchema,
  updateSpecialtySchema,
  updateUnitSchema,
} from './catalog.model.js';

const notFoundOf = (entity: CatalogEntity) => notFoundResponse(notFoundMessages[entity]);

const specialtyConflict = conflictResponse(uniqueConflicts.specialties_name_key, councilInUse);
const unitConflict = conflictResponse(uniqueConflicts.units_name_key);
const examTypeConflict = conflictResponse(uniqueConflicts.exam_types_code_key, uniqueConflicts.exam_types_name_key);
const limitResponse = (entity: CatalogEntity) =>
  errorResponse(`Active catalog entry limit reached (\`${CATALOG_LIMIT_CODE}\`).`, {
    message: catalogLimitMessages[entity],
    code: CATALOG_LIMIT_CODE,
  });
const limitNote = ` Each catalog accepts at most ${MAX_ACTIVE_CATALOG_ITEMS} active entries; beyond that, creating or reactivating is refused (\`${CATALOG_LIMIT_CODE}\`).`;
const deactivationNote =
  ' Deactivating is refused (`IN_USE`) while an active future booking is linked to the catalog entry.';

interface Operation extends Omit<OperationDoc, 'tag' | 'errors' | 'success'> {
  method: 'get' | 'post' | 'patch' | 'put';
  admin?: boolean;
  entity?: CatalogEntity;
  success: { status: 200 | 201; description: string; schema: z.ZodType };
  conflict?: ResponseConfig;
  restricted?: boolean;
  limited?: boolean;
}

function document({ admin = true, entity = 'unit', conflict, restricted, limited, ...operation }: Operation) {
  documentOperation({
    ...operation,
    tag: admin ? tags.administration.name : tags.catalog.name,
    errors: {
      ...(admin && { 403: restricted ? exampleRestrictedResponse : forbiddenResponse }),
      ...(operation.params && { 404: notFoundOf(entity) }),
      ...(conflict && { 409: conflict }),
      ...(limited && { 422: limitResponse(entity) }),
    },
  });
}

const localeNote = ` Names and instructions come ${inReaderLanguage}.`;
const pageNote = `Paginated list, in alphabetical order in the request language, including inactive entries. \`search\` looks in the original name and in the reviewed translations. Each item carries \`sourceLocale\`, the texts in each language (\`translations\`) and the outdated translations (\`staleTranslations\`).${localeNote}`;
const writeNote =
  ' Translatable texts sent in the main fields apply to the request language; `translations` carries the reviewed texts for the other languages. For a catalog entry created in another language, the main fields store the reviewed translation for the request language, and the original only changes through `translations`. When the original changes, the reviewed translations stay valid but appear in `staleTranslations` until they are saved again.';

document({
  method: 'get',
  path: '/api/specialties',
  operationId: 'listSpecialties',
  admin: false,
  summary: 'List active specialties',
  description: `Specialties available for booking, in alphabetical order.${localeNote}`,
  success: { status: 200, description: 'Active specialties.', schema: z.array(specialtySchema) },
});
document({
  method: 'get',
  path: '/api/units',
  operationId: 'listUnits',
  admin: false,
  summary: 'List active units',
  description: `Active units with their hours. With \`examTypeId\`, only the units that currently offer the exam. Address and phone are never translated.${localeNote}`,
  query: unitsQuery,
  success: { status: 200, description: 'Active units.', schema: z.array(unitSchema) },
});
document({
  method: 'get',
  path: '/api/exam-types',
  operationId: 'listExamTypes',
  admin: false,
  summary: 'List active exam types',
  description: `Exams available for booking, with duration and preparation instructions.${localeNote}`,
  success: { status: 200, description: 'Active exam types.', schema: z.array(examTypeSchema) },
});
document({
  method: 'get',
  path: '/api/admin/specialties',
  operationId: 'adminListSpecialties',
  summary: 'List specialties',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Page of specialties.', schema: specialtyPageSchema },
});
document({
  method: 'post',
  path: '/api/admin/specialties',
  operationId: 'adminCreateSpecialty',
  summary: 'Create specialty',
  description:
    'Creates an active specialty with its council and the default appointment duration (30 minutes if omitted). The request language becomes the original language.' +
    writeNote +
    limitNote,
  entity: 'specialty',
  limited: true,
  body: createSpecialtySchema,
  success: { status: 201, description: 'Specialty created.', schema: adminSpecialtySchema },
  conflict: specialtyConflict,
});
document({
  method: 'patch',
  path: '/api/admin/specialties/{id}',
  operationId: 'adminUpdateSpecialty',
  summary: 'Update, activate or deactivate specialty',
  description: `Updates only the fields sent. The new duration applies to future bookings created after the change.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  entity: 'specialty',
  limited: true,
  body: updateSpecialtySchema,
  success: { status: 200, description: 'Specialty updated.', schema: adminSpecialtySchema },
  conflict: conflictResponse(uniqueConflicts.specialties_name_key, councilInUse, inUse),
  restricted: true,
});
document({
  method: 'get',
  path: '/api/admin/units',
  operationId: 'adminListUnits',
  summary: 'List units',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Page of units.', schema: unitPageSchema },
});
document({
  method: 'post',
  path: '/api/admin/units',
  operationId: 'adminCreateUnit',
  summary: 'Create unit',
  description:
    'Creates an active unit with address, phone and the hours for each day it is open. The request language becomes the original language.' +
    writeNote +
    limitNote,
  limited: true,
  body: createUnitSchema,
  success: { status: 201, description: 'Unit created.', schema: adminUnitSchema },
  conflict: unitConflict,
});
document({
  method: 'patch',
  path: '/api/admin/units/{id}',
  operationId: 'adminUpdateUnit',
  summary: 'Update, activate or deactivate unit',
  description: `Updates only the fields sent. \`hours\`, when sent, replaces all of the unit's hours.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  limited: true,
  body: updateUnitSchema,
  success: { status: 200, description: 'Unit updated.', schema: adminUnitSchema },
  conflict: conflictResponse(uniqueConflicts.units_name_key, inUse),
  restricted: true,
});
document({
  method: 'get',
  path: '/api/admin/exam-types',
  operationId: 'adminListExamTypes',
  summary: 'List exam types',
  description: pageNote,
  query: catalogPageQuery,
  success: { status: 200, description: 'Page of exam types.', schema: examTypePageSchema },
});
document({
  method: 'post',
  path: '/api/admin/exam-types',
  operationId: 'adminCreateExamType',
  summary: 'Create exam type',
  description:
    'Creates an active exam type, laboratory or imaging, with a stable code, duration and preparation. The request language becomes the original language.' +
    writeNote +
    limitNote,
  entity: 'exam_type',
  limited: true,
  body: createExamTypeSchema,
  success: { status: 201, description: 'Exam type created.', schema: adminExamTypeSchema },
  conflict: examTypeConflict,
});
document({
  method: 'patch',
  path: '/api/admin/exam-types/{id}',
  operationId: 'adminUpdateExamType',
  summary: 'Update, activate or deactivate exam type',
  description: `Updates only the fields sent. Clearing the preparation (\`preparationNotes: null\` in the original language) also deletes its translations.${writeNote}${deactivationNote}${limitNote}`,
  params: idParams,
  entity: 'exam_type',
  limited: true,
  body: updateExamTypeSchema,
  success: { status: 200, description: 'Exam type updated.', schema: adminExamTypeSchema },
  conflict: conflictResponse(uniqueConflicts.exam_types_code_key, uniqueConflicts.exam_types_name_key, inUse),
});
document({
  method: 'get',
  path: '/api/admin/units/{id}/exam-offers',
  operationId: 'adminListExamOffers',
  summary: 'List exams offered by the unit',
  description: 'Exams the unit performs, with the capacity per time slot and whether the offer is active. The exam name comes in the request language.',
  params: idParams,
  success: { status: 200, description: 'Unit offers.', schema: z.array(examOfferSchema) },
});
document({
  method: 'put',
  path: '/api/admin/units/{id}/exam-offers/{examTypeId}',
  operationId: 'adminSaveExamOffer',
  summary: 'Offer an exam at the unit',
  description:
    'Creates or updates the exam offer at the unit. An inactive exam type can only have an inactive offer. Deactivating the offer is refused (`IN_USE`) while an active future exam depends on it, and reducing `capacityPerSlot` is also refused (`IN_USE`) when a confirmed exam that has not finished yet occupies a place above the new capacity. Returns all of the unit offers.',
  params: offerParams,
  body: saveOfferSchema,
  success: { status: 200, description: 'Unit offers.', schema: z.array(examOfferSchema) },
  conflict: conflictResponse(examTypeInactive, inUse, capacityInUse),
});
document({
  method: 'get',
  path: '/api/admin/policy',
  operationId: 'adminGetPolicy',
  summary: 'View the booking policy',
  description:
    'Late cancellation windows, reschedule limit, horizon, minimum notice and limits of future active bookings per patient (total, appointments and exams), plus the automatic jobs: reminder e-mail notice, deadline to close appointments with no outcome, and retention of notifications and audit records. Security limits, such as login and password reset attempts, are fixed in the code and are not shown here.',
  success: { status: 200, description: 'Policy in effect.', schema: policySchema },
});
document({
  method: 'put',
  path: '/api/admin/policy',
  operationId: 'adminUpdatePolicy',
  summary: 'Update the booking policy',
  description: `Replaces all policy values and records \`policy.updated\` in the audit log. It applies to the next patient and doctor actions: lowering an active booking limit cancels nothing, it only blocks new bookings while the patient is at the limit. Each active booking limit is between 1 and ${MAX_ACTIVE_LIMIT}. The appointment limit and the exam limit cannot exceed the total limit (\`maxActiveBookings\`); otherwise the request returns 400. The jobs apply from their next run: reducing retention deletes, in the next cleanup, whatever becomes older than the new period, and audit records are only deleted after \`auditRetentionDays\` days.`,
  body: policyInputSchema,
  success: { status: 200, description: 'Policy updated.', schema: policySchema },
});

interface CatalogRouterDeps {
  controller: CatalogController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createCatalogRouter({ controller, requireAuth, requireAdmin }: CatalogRouterDeps): Router {
  const readLimit = limitRequests(120);
  const adminLimit = limitRequests(120);
  const adminOnly = [noStore, requireAuth, requireAdmin];

  const router = Router();
  router.get('/api/specialties', readLimit, requireAuth, controller.activeSpecialties);
  router.get('/api/units', readLimit, requireAuth, controller.activeUnits);
  router.get('/api/exam-types', readLimit, requireAuth, controller.activeExamTypes);
  router.get('/api/admin/specialties', adminLimit, ...adminOnly, controller.specialtyPage);
  router.post('/api/admin/specialties', adminLimit, ...adminOnly, controller.createSpecialty);
  router.patch('/api/admin/specialties/:id', adminLimit, ...adminOnly, controller.updateSpecialty);
  router.get('/api/admin/units', adminLimit, ...adminOnly, controller.unitPage);
  router.post('/api/admin/units', adminLimit, ...adminOnly, controller.createUnit);
  router.patch('/api/admin/units/:id', adminLimit, ...adminOnly, controller.updateUnit);
  router.get('/api/admin/exam-types', adminLimit, ...adminOnly, controller.examTypePage);
  router.post('/api/admin/exam-types', adminLimit, ...adminOnly, controller.createExamType);
  router.patch('/api/admin/exam-types/:id', adminLimit, ...adminOnly, controller.updateExamType);
  router.get('/api/admin/units/:id/exam-offers', adminLimit, ...adminOnly, controller.offers);
  router.put('/api/admin/units/:id/exam-offers/:examTypeId', adminLimit, ...adminOnly, controller.saveOffer);
  router.get('/api/admin/policy', adminLimit, ...adminOnly, controller.policy);
  router.put('/api/admin/policy', adminLimit, ...adminOnly, controller.savePolicy);
  return router;
}
