import '../../docs/zod-extend.js';
import { z } from 'zod';
import { actorTypes, auditActions } from '../../database/schema/audit-logs.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { localized } from '../../lib/messages.js';
import { uuidParam } from '../../lib/params.js';
import { civilDay, endNotBeforeStart } from '../doctors/doctors.model.js';

const entityNeedsType = {
  path: ['entityType'],
  ...localized({ pt: 'Informe o tipo do item junto com o item.', en: 'Enter the item type along with the item.' }),
};

export const DEFAULT_AUDIT_PAGE = 30;
export const MAX_AUDIT_PAGE = 100;

export const auditLogsQuery = z
  .strictObject({
    from: civilDay.optional().openapi({
      description: 'First day, in São Paulo time.',
      example: '2026-11-01',
    }),
    to: civilDay.optional().openapi({
      description: 'Last day, inclusive, in São Paulo time.',
      example: '2026-11-27',
    }),
    action: z.enum(auditActions).optional().openapi({
      description: 'Only records of this action, among those in the catalog.',
      example: 'user.deactivated',
    }),
    actorId: uuidParam.optional().openapi({ description: 'Only actions performed by this account.' }),
    entityType: z.string().trim().min(1).max(40).optional().openapi({
      description: 'Only records of this item type, such as `user`, `unit` or `settings`.',
      example: 'user',
    }),
    entityId: z.string().trim().min(1).max(64).optional().openapi({
      description: 'Only records of this item. Requires `entityType`.',
      example: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30',
    }),
    cursor: uuidParam.optional().openapi({
      description: 'The `nextCursor` of the previous response, to fetch the older records.',
    }),
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_AUDIT_PAGE)
      .default(DEFAULT_AUDIT_PAGE)
      .openapi({ description: `How many records per response, from 1 to ${MAX_AUDIT_PAGE}.`, example: DEFAULT_AUDIT_PAGE }),
  })
  .refine(({ from, to }) => !from || !to || to >= from, endNotBeforeStart)
  .refine(({ entityId, entityType }) => !entityId || entityType !== undefined, entityNeedsType);

export type AuditLogsQuery = z.infer<typeof auditLogsQuery>;

const actorSchema = z.object({
  id: z.uuid(),
  fullName: z.string().openapi({ example: 'Marina Costa' }),
  email: z.string().openapi({ example: 'marina.costa@email.com' }),
});

const auditLogSchema = registry.register(
  'AuditLog',
  z.object({
    id: z.uuid(),
    createdAt: z.iso.datetime(),
    actorType: z.enum(actorTypes).openapi({
      description: '`user` for accounts, `integration` for external systems and `system` for automatic routines.',
    }),
    actor: nullableRef(actorSchema).openapi({
      description: 'Account that acted. Null for automatic routines, integrations, accounts that no longer exist and accounts deleted by the person themselves.',
    }),
    action: z
      .string()
      .openapi({ description: 'Recorded action, such as `user.deactivated`.', example: 'user.deactivated' }),
    entityType: z.string().nullable().openapi({ example: 'user' }),
    entityId: z.string().nullable().openapi({ example: '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f30' }),
    metadata: z
      .record(z.string(), z.unknown())
      .openapi({
        description: `Details of the action, such as the changed fields. Never stores passwords or keys. The \`title\` of a notice and the \`name\` of a catalog item are free text written by people.${translatedOnRead}`,
      }),
    ip: z.string().nullable().openapi({ example: '203.0.113.7' }),
  }),
);

export const auditLogPageSchema = registry.register(
  'AuditLogPage',
  z.object({
    items: z.array(auditLogSchema),
    nextCursor: z.uuid().nullable().openapi({
      description: 'Send in `cursor` to fetch the next records. Null when there are no more.',
    }),
  }),
);

export type AuditLog = z.infer<typeof auditLogSchema>;
export type AuditLogPage = z.infer<typeof auditLogPageSchema>;
