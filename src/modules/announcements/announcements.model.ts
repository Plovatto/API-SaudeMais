import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  announcementSeverities,
  MAX_ANNOUNCEMENT_BODY,
  MAX_ANNOUNCEMENT_TARGETS,
  MAX_ANNOUNCEMENT_TITLE,
} from '../../database/schema/announcements.js';
import { roles } from '../../database/schema/users.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { countSchema } from '../../docs/common-schemas.js';
import { localized, type Message } from '../../lib/messages.js';
import { paginatedSchema, paginationQuery } from '../../lib/pagination.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { translationDetails, translationsInput } from '../content-translations/content-translations.model.js';
import { areaQuery } from '../notifications/notifications.model.js';
import { endNotAfterStart } from './announcements.messages.js';

export const MAX_VISIBLE_ANNOUNCEMENTS = 5;

export const MIN_REPORTED_PATIENTS = 5;

interface CountedAudience {
  audienceRoles: readonly string[];
  audienceUnitIds: readonly string[];
  audienceSpecialtyIds: readonly string[];
}

const narrowsPatients = ({ audienceRoles, audienceUnitIds, audienceSpecialtyIds }: CountedAudience) =>
  audienceRoles.includes('patient') && audienceUnitIds.length + audienceSpecialtyIds.length > 0;

export const reportedCount = (count: number, audience: CountedAudience): number | null =>
  count > 0 && count < MIN_REPORTED_PATIENTS && narrowsPatients(audience) ? null : count;

const smallCountNote = ` Quando o público inclui pacientes e tem unidades ou especialidades, contagens de 1 a ${MIN_REPORTED_PATIENTS - 1} vêm como \`null\` para não expor quem se consultou ali.`;

const reportedCountSchema = (description: string, example: number) =>
  countSchema(`${description}${smallCountNote}`, example).nullable();

export const announcementStatuses = ['scheduled', 'active', 'ended'] as const;
export type AnnouncementStatus = (typeof announcementStatuses)[number];

export const endBeforeStart = { path: ['endsAt'], ...localized(endNotAfterStart) };

const instant = (description: string, example: string) =>
  z.iso
    .datetime({
      offset: true,
      ...localized({ pt: 'Use data e hora no formato ISO 8601.', en: 'Use date and time in ISO 8601 format.' }),
    }).openapi({ description, example });

const distinct = (values: readonly string[]) => new Set(values).size === values.length;

const audienceIds = (noun: Message, description: string, example: string) =>
  z
    .array(uuidParam)
    .max(
      MAX_ANNOUNCEMENT_TARGETS,
      localized({
        pt: `Escolha no máximo ${MAX_ANNOUNCEMENT_TARGETS} ${noun.pt}.`,
        en: `Choose at most ${MAX_ANNOUNCEMENT_TARGETS} ${noun.en}.`,
      }),
    )
    .refine(distinct, localized({ pt: `Não repita ${noun.pt}.`, en: `Do not repeat ${noun.en}.` }))
    .openapi({ description, example: [example] });

const fields = {
  title: boundedText({ pt: 'O título', en: 'The title' }, 1, MAX_ANNOUNCEMENT_TITLE).openapi({ example: 'Manutenção programada' }),
  body: boundedText({ pt: 'O texto', en: 'The text' }, 1, MAX_ANNOUNCEMENT_BODY, { multiline: true }).openapi({
    description: 'Texto simples, exibido como está, sem formatação.',
    example: 'O sistema ficará fora do ar no sábado, das 2h às 4h.',
  }),
  severity: z.enum(announcementSeverities, localized({
      pt: 'Escolha a gravidade: info, warning ou critical.',
      en: 'Choose the severity: info, warning or critical.',
    })).openapi({
    description: 'Gravidade: `info`, `warning` ou `critical`. Comunicados críticos aparecem primeiro.',
    example: 'info',
  }),
  audienceRoles: z
    .array(z.enum(roles, localized({
          pt: 'Escolha os perfis: patient, doctor ou admin.',
          en: 'Choose the roles: patient, doctor or admin.',
        })))
    .min(1, localized({ pt: 'Escolha ao menos um perfil.', en: 'Choose at least one role.' }))
    .refine(distinct, localized({ pt: 'Não repita perfis.', en: 'Do not repeat roles.' }))
    .openapi({ description: 'Perfis que veem o comunicado, sem repetição.', example: ['patient', 'doctor'] }),
  audienceUnitIds: audienceIds(
    { pt: 'unidades', en: 'units' },
    `Unidades do público, sem repetição, até ${MAX_ANNOUNCEMENT_TARGETS}. Paciente entra com agendamento ativo futuro ou dos últimos 12 meses na unidade; médico, pela unidade em que atende. Vazio: todas. Não se aplica a administradores.`,
    '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f31',
  ),
  audienceSpecialtyIds: audienceIds(
    { pt: 'especialidades', en: 'specialties' },
    `Especialidades do público, sem repetição, até ${MAX_ANNOUNCEMENT_TARGETS}. Paciente entra com consulta ativa futura ou dos últimos 12 meses na especialidade (exames não têm especialidade); médico, pela especialidade dele. Com unidades também, o mesmo agendamento ou perfil precisa casar as duas. Vazio: todas.`,
    '0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f32',
  ),
  startsAt: instant('Quando o comunicado passa a aparecer. Sem ele, agora.', '2026-11-28T12:00:00.000Z'),
  endsAt: instant('Quando deixa de aparecer; precisa ser depois do início.', '2026-11-29T12:00:00.000Z'),
};

const translationExample = { title: 'Scheduled maintenance', body: 'The system will be down on Saturday from 2 to 4 a.m.' };
const translations = translationsInput({ title: fields.title, body: fields.body }, translationExample);

const closesAfterOpening = ({ startsAt, endsAt }: { startsAt?: string | undefined; endsAt?: string | null | undefined }) =>
  !startsAt || !endsAt || Date.parse(endsAt) > Date.parse(startsAt);

export const createAnnouncementSchema = registry.register(
  'CreateAnnouncementRequest',
  z
    .strictObject({
      title: fields.title,
      body: fields.body,
      severity: fields.severity.default('info'),
      audienceRoles: fields.audienceRoles,
      audienceUnitIds: fields.audienceUnitIds.default([]),
      audienceSpecialtyIds: fields.audienceSpecialtyIds.default([]),
      startsAt: fields.startsAt.optional(),
      endsAt: fields.endsAt.nullable().optional(),
      translations,
    })
    .refine(closesAfterOpening, endBeforeStart)
    .openapi({
      example: {
        title: 'Manutenção programada',
        body: 'O sistema ficará fora do ar no sábado, das 2h às 4h.',
        severity: 'warning',
        audienceRoles: ['patient', 'doctor'],
        audienceUnitIds: ['0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f31'],
        audienceSpecialtyIds: [],
        startsAt: '2026-11-28T12:00:00.000Z',
        endsAt: '2026-11-29T12:00:00.000Z',
      },
    }),
);

export const updateAnnouncementSchema = registry.register(
  'UpdateAnnouncementRequest',
  z
    .strictObject({
      title: fields.title.optional(),
      body: fields.body.optional(),
      severity: fields.severity.optional(),
      audienceRoles: fields.audienceRoles.optional(),
      audienceUnitIds: fields.audienceUnitIds.optional(),
      audienceSpecialtyIds: fields.audienceSpecialtyIds.optional(),
      startsAt: fields.startsAt.optional(),
      endsAt: fields.endsAt.nullable().optional().openapi({
        description: 'Quando deixa de aparecer; `null` remove o fim. Precisa ser depois do início.',
      }),
      translations,
    })
    .refine((data) => Object.values(data).some((value) => value !== undefined), {
      ...localized({ pt: 'Envie pelo menos um campo para alterar.', en: 'Send at least one field to update.' }),
    })
    .refine(closesAfterOpening, endBeforeStart)
    .openapi({ example: { severity: 'critical', endsAt: null } }),
);

export const announcementReachSchema = registry.register(
  'AnnouncementReachRequest',
  z
    .strictObject({
      audienceRoles: fields.audienceRoles,
      audienceUnitIds: fields.audienceUnitIds.default([]),
      audienceSpecialtyIds: fields.audienceSpecialtyIds.default([]),
    })
    .openapi({
      example: { audienceRoles: ['patient'], audienceUnitIds: ['0190a5d2-7c1e-7b3a-9f4d-2e8b6c1a5f31'], audienceSpecialtyIds: [] },
    }),
);

export const announcementReachResultSchema = registry.register(
  'AnnouncementReach',
  z.object({
    users: reportedCountSchema('Contas ativas que veriam o comunicado agora, sem contar a mesma pessoa duas vezes.', 42),
  }),
);

export const announcementsQuery = paginationQuery.extend({
  status: z.enum(announcementStatuses).optional().openapi({
    description: 'Só os agendados (`scheduled`), no ar agora (`active`) ou encerrados (`ended`).',
  }),
});

export const visibleQuery = areaQuery;

export const announcementSchema = registry.register(
  'Announcement',
  z.object({
    id: z.uuid(),
    title: z.string().openapi({ example: 'Manutenção programada' }),
    body: z.string().openapi({ example: 'O sistema ficará fora do ar no sábado, das 2h às 4h.' }),
    severity: z.enum(announcementSeverities),
    audienceRoles: z.array(z.enum(roles)),
    audienceUnitIds: z.array(z.uuid()).openapi({ description: 'Unidades do público; vazio é todas.' }),
    audienceSpecialtyIds: z.array(z.uuid()).openapi({ description: 'Especialidades do público; vazio é todas.' }),
    seenCount: reportedCountSchema('Pessoas que já receberam o comunicado na tela.', 120),
    dismissedCount: reportedCountSchema('Pessoas que dispensaram o comunicado.', 35),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime().nullable(),
    status: z.enum(announcementStatuses).openapi({
      description: '`scheduled` antes do início, `active` no ar, `ended` depois do fim. Calculado na hora da consulta.',
    }),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    ...translationDetails(['title', 'body'], translationExample),
  }),
);

export const announcementPageSchema = registry.register('AnnouncementPage', paginatedSchema(announcementSchema));

const visibleAnnouncementSchema = registry.register(
  'VisibleAnnouncement',
  z.object({
    id: z.uuid(),
    title: z.string().openapi({ description: `Título.${translatedOnRead}`, example: 'Manutenção programada' }),
    body: z
      .string()
      .openapi({ description: `Texto.${translatedOnRead}`, example: 'O sistema ficará fora do ar no sábado, das 2h às 4h.' }),
    severity: z.enum(announcementSeverities),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime().nullable(),
  }),
);

export const visibleAnnouncementsSchema = registry.register(
  'VisibleAnnouncements',
  z.object({ items: z.array(visibleAnnouncementSchema) }),
);

export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;
export type AnnouncementsQuery = z.infer<typeof announcementsQuery>;
export type AnnouncementAudience = z.infer<typeof announcementReachSchema>;
export type Announcement = z.infer<typeof announcementSchema>;
export type VisibleAnnouncement = z.infer<typeof visibleAnnouncementSchema>;
