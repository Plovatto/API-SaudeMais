import '../../docs/zod-extend.js';
import { z } from 'zod';
import { examKinds } from '../../database/schema/catalog.js';
import { diagnosisVerifications } from '../../database/schema/icd-codes.js';
import { ADDENDUM_LIMIT, MAX_ADDENDA, MAX_DIAGNOSES, NOTE_LIMITS, REQUEST_NOTE_LIMIT } from '../../database/schema/visit-records.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { registry } from '../../docs/registry.js';
import { localized, translate, type Message } from '../../lib/messages.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { icdCodeSchema } from '../icd-codes/icd-codes.model.js';
import { noteRequired } from './visit-records.messages.js';

export const MAX_EXAM_REQUESTS = 10;
export const FOLLOW_UP_DAYS = { min: 7, max: 365 } as const;
export const EDIT_WINDOW_HOURS = 24;

const noteText = (label: Message, max: number, description: string, example: string) =>
  boundedText(label, 0, max, { multiline: true }).optional().openapi({ description, example });

const noteFields = {
  chiefComplaint: noteText(
    { pt: 'A queixa principal', en: 'The chief complaint' },
    NOTE_LIMITS.chiefComplaint,
    'Queixa principal, nas palavras do médico. Privada: só médicos veem.',
    'Dor de cabeça há três dias.',
  ),
  findings: noteText(
    { pt: 'Os achados', en: 'The findings' },
    NOTE_LIMITS.findings,
    'Achados do exame clínico. Privados: só médicos veem.',
    'Pressão elevada, sem outros achados.',
  ),
  plan: noteText(
    { pt: 'A conduta', en: 'The plan' },
    NOTE_LIMITS.plan,
    'Conduta e raciocínio clínico. Privada: só médicos veem.',
    'Pedir hemograma e reavaliar em 30 dias.',
  ),
  patientInstructions: noteText(
    { pt: 'As orientações', en: 'The instructions' },
    NOTE_LIMITS.patientInstructions,
    'Orientações ao paciente; é o único campo da evolução que o paciente vê.',
    'Beber bastante água e evitar sal.',
  ),
  assessment: noteText(
    { pt: 'A avaliação', en: 'The assessment' },
    NOTE_LIMITS.assessment,
    'Avaliação: hipóteses e diagnósticos, o "A" do SOAP. Privada: só médicos veem.',
    'Hipertensão arterial sem controle; descartar causa secundária.',
  ),
};

const diagnosisInput = z.strictObject({
  icdCodeId: uuidParam.openapi({ description: 'Código CID-10 da busca `GET /api/icd-codes`.' }),
  verification: z.enum(diagnosisVerifications).openapi({
    description: 'Hipótese (`hypothesis`) ou diagnóstico confirmado (`confirmed`).',
    example: 'hypothesis',
  }),
  addToProblems: z.boolean().optional().openapi({
    description:
      'Se o código entra na lista de problemas do paciente (padrão: sim), com a mesma verificação. Um problema ativo com o mesmo código não é duplicado.',
    example: true,
  }),
});

const diagnosesField = z
  .array(diagnosisInput)
  .max(
    MAX_DIAGNOSES,
    localized({
      pt: `Informe no máximo ${MAX_DIAGNOSES} códigos CID-10.`,
      en: `Enter at most ${MAX_DIAGNOSES} ICD-10 codes.`,
    }),
  )
  .refine(
    (items) => new Set(items.map((item) => item.icdCodeId)).size === items.length,
    localized({ pt: 'Informe cada código CID-10 uma vez.', en: 'Enter each ICD-10 code only once.' }),
  )
  .optional();

const hasAnyText = (note: Record<string, unknown>) =>
  Object.values(note).some((value) => typeof value === 'string' && Boolean(value));

export const clinicalNoteInput = registry.register(
  'ClinicalNoteInput',
  z
    .strictObject({
      ...noteFields,
      diagnoses: diagnosesField.openapi({ description: `Até ${MAX_DIAGNOSES} códigos CID-10 da avaliação.` }),
    })
    .refine(hasAnyText, localized(noteRequired))
    .openapi({ description: 'Evolução clínica da consulta. Campos vazios ficam sem texto.' }),
);

export const updateClinicalNoteSchema = registry.register(
  'UpdateClinicalNoteRequest',
  z
    .strictObject({
      ...noteFields,
      diagnoses: diagnosesField.openapi({
        description: `Os códigos CID-10 da avaliação, até ${MAX_DIAGNOSES}; ausente mantém os atuais e lista vazia tira todos.`,
      }),
    })
    .openapi({
      description:
        'Campos da evolução a mudar. Campo ausente fica como está; texto vazio apaga o campo. A evolução precisa continuar com pelo menos um campo preenchido.',
    }),
);

const requestNote = (description: string, example: string) =>
  boundedText({ pt: 'A observação', en: 'The note' }, 0, REQUEST_NOTE_LIMIT, { multiline: true })
    .optional()
    .openapi({ description, example });

const examRequestInput = z.strictObject({
  examTypeId: uuidParam.openapi({ description: 'Tipo de exame ativo do catálogo.' }),
  note: requestNote('Observação para o paciente sobre este exame.', 'Fazer em jejum de 8 horas.'),
});

const followUpInput = z.strictObject({
  inDays: z
    .int(localized({ pt: 'Informe o prazo em dias inteiros.', en: 'Enter the time frame in whole days.' }))
    .min(FOLLOW_UP_DAYS.min, localized({ pt: 'O retorno é de 7 a 365 dias.', en: 'The follow-up is 7 to 365 days away.' }))
    .max(FOLLOW_UP_DAYS.max, localized({ pt: 'O retorno é de 7 a 365 dias.', en: 'The follow-up is 7 to 365 days away.' }))
    .openapi({ description: 'Em quantos dias, contados da conclusão, o paciente deve voltar.', example: 30 }),
  note: requestNote('Observação para o paciente sobre o retorno.', 'Trazer os resultados dos exames.'),
});

export const visitRecordInput = registry.register(
  'VisitRecordInput',
  z
    .strictObject({
      note: clinicalNoteInput.optional(),
      examRequests: z
        .array(examRequestInput)
        .max(
          MAX_EXAM_REQUESTS,
          localized({
            pt: `Peça no máximo ${MAX_EXAM_REQUESTS} exames por consulta.`,
            en: `Request at most ${MAX_EXAM_REQUESTS} exams per appointment.`,
          }),
        )
        .refine(
          (items) => new Set(items.map((item) => item.examTypeId)).size === items.length,
          localized({ pt: 'Peça cada tipo de exame uma vez.', en: 'Request each exam type only once.' }),
        )
        .optional()
        .openapi({ description: 'Exames pedidos ao paciente, um por tipo de exame.' }),
      followUp: followUpInput.optional().openapi({ description: 'Retorno sugerido ao paciente.' }),
    })
    .superRefine((record, ctx) => {
      if (!record.note && !record.examRequests?.length && !record.followUp) {
        ctx.addIssue({
          code: 'custom',
          message: translate({
            pt: 'Envie a evolução, os exames ou o retorno.',
            en: 'Send the clinical note, the exams or the follow-up.',
          }),
        });
      }
    })
    .openapi({
      description:
        'Registro do atendimento: evolução clínica, pedidos de exame e retorno sugerido, gravados na mesma transação da conclusão.',
    }),
);

export const requestStatuses = ['requested', 'scheduled', 'done'] as const;

export const requestStatus = z.enum(requestStatuses).openapi({
  description:
    'Situação, calculada pelo agendamento ligado: em aberto (`requested`, também quando o agendamento foi cancelado, expirou ou teve falta), agendado (`scheduled`) ou realizado (`done`).',
  example: 'requested',
});

const named = z.object({ id: z.uuid(), name: z.string().openapi({ example: 'Hemograma completo' }) });
const doctorRef = z.object({ id: z.uuid(), fullName: z.string().openapi({ example: 'Dr. Carlos Mendes' }) });
export const freeNote = (description: string) =>
  z.string().nullable().openapi({ description: `${description}${translatedOnRead}` });

const noteTexts = {
  chiefComplaint: freeNote('Queixa principal.'),
  findings: freeNote('Achados.'),
  plan: freeNote('Conduta.'),
  patientInstructions: freeNote('Orientações ao paciente.'),
  assessment: freeNote('Avaliação.'),
};

const noteDiagnoses = z.array(
  z.object({
    icd: icdCodeSchema,
    verification: z.enum(diagnosisVerifications).openapi({ example: 'confirmed' }),
  }),
).openapi({ description: 'Códigos CID-10 da avaliação, na ordem informada.' });

const noteVersionField = z.int().min(1).openapi({ description: 'Número da versão, a partir de 1.', example: 2 });

const clinicalNoteSchema = registry.register(
  'ClinicalNote',
  z
    .object({
      ...noteTexts,
      diagnoses: noteDiagnoses,
      version: noteVersionField.openapi({ description: 'Versão atual da evolução, a partir de 1.' }),
      edited: z.boolean().openapi({ description: 'Se a evolução foi editada depois de gravada (versão maior que 1).' }),
      createdAt: z.iso.datetime(),
      updatedAt: z.iso.datetime().openapi({ description: 'Quando a versão atual foi gravada.' }),
    })
    .openapi({ description: 'Versão atual da evolução clínica; só médicos veem os campos privados.' }),
);

const noteAddendumSchema = registry.register(
  'ClinicalNoteAddendum',
  z
    .object({
      id: z.uuid(),
      author: doctorRef,
      text: freeNote('Texto do adendo.'),
      createdAt: z.iso.datetime(),
    })
    .openapi({ description: 'Adendo à evolução: texto imutável com autor e data, acrescentado depois do prazo de edição.' }),
);

export const noteHistorySchema = registry.register(
  'ClinicalNoteHistory',
  z.object({
    versions: z
      .array(
        z.object({
          version: noteVersionField,
          author: doctorRef,
          ...noteTexts,
          diagnoses: noteDiagnoses,
          createdAt: z.iso.datetime().openapi({ description: 'Quando esta versão foi gravada.' }),
        }),
      )
      .openapi({ description: 'Todas as versões da evolução, da mais nova para a mais antiga.' }),
    addenda: z.array(noteAddendumSchema).openapi({ description: 'Adendos, do mais antigo para o mais novo.' }),
  }),
);

export const addendumInput = registry.register(
  'ClinicalNoteAddendumInput',
  z.strictObject({
    text: boundedText({ pt: 'O adendo', en: 'The addendum' }, 1, ADDENDUM_LIMIT, { multiline: true }).openapi({
      description: 'Texto do adendo. Depois de gravado, não muda nem sai.',
      example: 'Paciente retornou com o resultado do hemograma, sem alterações.',
    }),
  }),
);

const recordedExamRequest = z.object({
  id: z.uuid(),
  examType: named,
  note: freeNote('Observação do médico.'),
  status: requestStatus,
});

const recordedFollowUp = z.object({
  dueOn: z.iso.date().openapi({ description: 'Data limite sugerida para o retorno.', example: '2026-12-20' }),
  specialty: named.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', name: 'Cardiologia' } }),
  note: freeNote('Observação do médico.'),
  status: requestStatus,
});

export const visitRecordSchema = registry.register(
  'VisitRecord',
  z.object({
    note: nullableRef(clinicalNoteSchema).openapi({ description: 'Evolução; nula quando não foi registrada.' }),
    addenda: z.array(noteAddendumSchema).openapi({ description: 'Adendos à evolução, do mais antigo para o mais novo.' }),
    examRequests: z.array(recordedExamRequest).openapi({ description: 'Exames pedidos na consulta.' }),
    followUp: recordedFollowUp.nullable().openapi({ description: 'Retorno sugerido; nulo quando não houve.' }),
    editableUntil: z.iso.datetime().nullable().openapi({
      description: `Até quando o médico que atendeu pode editar a evolução: ${EDIT_WINDOW_HOURS} horas depois da conclusão. Nulo se a consulta não foi concluída.`,
    }),
    canEdit: z.boolean().openapi({ description: 'Se quem vê pode editar a evolução agora.' }),
    canAddend: z.boolean().openapi({
      description: `Se quem vê pode acrescentar um adendo agora: só quem atendeu, com a evolução registrada, depois do prazo de edição ou do limite de versões, até ${MAX_ADDENDA} adendos.`,
    }),
  }),
);

export const carePlanSchema = registry.register(
  'CarePlan',
  z.object({
    examRequests: z
      .array(
        z.object({
          id: z.uuid().openapi({ description: 'Envie como `examRequestId` ao agendar o exame.' }),
          examType: named.extend({ kind: z.enum(examKinds).openapi({ example: 'lab' }) }),
          doctor: doctorRef,
          requestedAt: z.iso.datetime().openapi({ description: 'Início da consulta em que o exame foi pedido.' }),
          note: freeNote('Observação do médico.'),
        }),
      )
      .openapi({ description: 'Exames pedidos e ainda não agendados, do mais novo para o mais antigo.' }),
    followUps: z
      .array(
        z.object({
          id: z.uuid().openapi({ description: 'Envie como `followUpId` ao pedir a consulta de retorno.' }),
          doctor: doctorRef,
          specialty: named.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', name: 'Cardiologia' } }),
          dueOn: z.iso.date().openapi({ example: '2026-12-20' }),
          note: freeNote('Observação do médico.'),
        }),
      )
      .openapi({ description: 'Retornos sugeridos ainda não agendados, do prazo mais próximo para o mais distante.' }),
  }),
);

export const examRequestIdField = uuidParam.optional().openapi({
  description: 'Pedido de exame em aberto que este agendamento atende; o tipo de exame precisa ser o do pedido.',
});

export const followUpIdField = uuidParam.optional().openapi({
  description: 'Retorno sugerido em aberto que esta consulta atende; exige `visitType` `follow_up` e a especialidade do retorno.',
});

export type VisitRecordInput = z.infer<typeof visitRecordInput>;
export type ClinicalNoteInput = z.infer<typeof updateClinicalNoteSchema>;
export type VisitRecord = z.infer<typeof visitRecordSchema>;
export type NoteHistory = z.infer<typeof noteHistorySchema>;
export type AddendumInput = z.infer<typeof addendumInput>;
export type CarePlan = z.infer<typeof carePlanSchema>;
export type RequestStatus = (typeof requestStatuses)[number];
