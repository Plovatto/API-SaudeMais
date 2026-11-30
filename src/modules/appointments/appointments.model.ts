import '../../docs/zod-extend.js';
import { z } from 'zod';
import {
  ARRIVAL_WINDOW_MINUTES,
  bookingActorTypes,
  bookingEventTypes,
  bookingStatuses,
  cancellerRoles,
  visitTypes,
} from '../../database/schema/bookings.js';
import { nullableRef } from '../../docs/common-schemas.js';
import { translatedOnRead } from '../content-translations/content-translations.model.js';
import { registry } from '../../docs/registry.js';
import { localized, translate, type Message } from '../../lib/messages.js';
import { uuidParam } from '../../lib/params.js';
import { boundedText } from '../../lib/text.js';
import { cancelBlockedReasons, rescheduleBlockedReasons } from '../bookings/booking-policy.js';
import { doctorSchema, specialtyRefSchema } from '../doctors/doctors.model.js';
import { ratingStateShape } from '../visit-ratings/visit-ratings.model.js';
import { followUpIdField, visitRecordInput } from '../visit-records/visit-records.model.js';

export const visitType = z.enum(visitTypes, localized({
  pt: 'Escolha o tipo de consulta.',
  en: 'Choose the appointment type.',
})).openapi({
  description:
    'Tipo de consulta: primeira consulta (`first_visit`), rotina (`routine`), retorno (`follow_up`) ou avaliação de exames (`exam_review`).',
  example: 'first_visit',
});

export const instant = (message: Message, description: string) =>
  z.iso.datetime({ offset: true, ...localized(message) }).openapi({ description, example: '2026-11-23T11:00:00.000Z' });

export const bookAppointmentSchema = registry.register(
  'BookAppointmentRequest',
  z.strictObject({
    doctorId: uuidParam.openapi({ description: 'Médico escolhido.' }),
    specialtyId: uuidParam.openapi({ description: 'Especialidade escolhida; precisa ser uma das especialidades ativas do médico, e fica gravada no agendamento.' }),
    visitType,
    startsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Início da vaga, como veio da lista de vagas.',
    ),
    notes: boundedText({ pt: 'O texto das observações', en: 'The notes' }, 0, 500, { multiline: true })
      .optional()
      .openapi({ description: 'Observações para o médico.', example: 'Tenho alergia a dipirona.' }),
    followUpId: followUpIdField,
  }),
);

export const seenStartsAt = instant(
  { pt: 'Envie o startsAt do agendamento como ele apareceu na tela.', en: 'Send the startsAt of the booking as it appeared on screen.' },
  'Início do agendamento como o cliente o exibiu. Se ele mudou desde então, a resposta é `INVALID_STATE`.',
);

const seenRequest = () => z.strictObject({ startsAt: seenStartsAt });

export const confirmAppointmentSchema = registry.register('ConfirmAppointmentRequest', seenRequest());

export const recordAppointmentSchema = registry.register('RecordAppointmentRequest', seenRequest());

const SYSTOLIC_RANGE = localized({
  pt: 'A sistólica vai de 50 a 300 mmHg.',
  en: 'Systolic pressure ranges from 50 to 300 mmHg.',
});
const DIASTOLIC_RANGE = localized({
  pt: 'A diastólica vai de 30 a 200 mmHg.',
  en: 'Diastolic pressure ranges from 30 to 200 mmHg.',
});
const WEIGHT_RANGE = localized({ pt: 'O peso vai de 1 a 500 kg.', en: 'Weight ranges from 1 to 500 kg.' });

export const metricFields = {
  systolic: z
    .int(localized({
      pt: 'Informe a sistólica em mmHg, sem casas decimais.',
      en: 'Enter the systolic pressure in mmHg, without decimals.',
    }))
    .min(50, SYSTOLIC_RANGE)
    .max(300, SYSTOLIC_RANGE)
    .openapi({ description: 'Pressão sistólica, em mmHg.', example: 120 }),
  diastolic: z
    .int(localized({
      pt: 'Informe a diastólica em mmHg, sem casas decimais.',
      en: 'Enter the diastolic pressure in mmHg, without decimals.',
    }))
    .min(30, DIASTOLIC_RANGE)
    .max(200, DIASTOLIC_RANGE)
    .openapi({ description: 'Pressão diastólica, em mmHg.', example: 80 }),
  weightKg: z
    .number(localized({ pt: 'Informe o peso em kg.', en: 'Enter the weight in kg.' }))
    .min(1, WEIGHT_RANGE)
    .max(500, WEIGHT_RANGE)
    .multipleOf(
      0.01,
      localized({
        pt: 'Informe o peso com no máximo duas casas decimais.',
        en: 'Enter the weight with at most two decimal places.',
      }),
    )
    .openapi({ description: 'Peso, em kg, com até duas casas decimais.', example: 72.4 }),
};

const healthMetricsInput = registry.register(
  'HealthMetricsInput',
  z
    .strictObject({
      systolic: metricFields.systolic.optional(),
      diastolic: metricFields.diastolic.optional(),
      weightKg: metricFields.weightKg.optional(),
    })
    .superRefine(({ systolic, diastolic, weightKg }, ctx) => {
      if (systolic === undefined && diastolic === undefined && weightKg === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: translate({ pt: 'Informe a pressão, o peso ou os dois.', en: 'Enter the blood pressure, the weight or both.' }),
        });
      } else if (systolic === undefined && diastolic !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['systolic'],
          message: translate({ pt: 'Informe a sistólica junto com a diastólica.', en: 'Enter the systolic pressure together with the diastolic.' }),
        });
      } else if (systolic !== undefined && diastolic === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: ['diastolic'],
          message: translate({ pt: 'Informe a diastólica junto com a sistólica.', en: 'Enter the diastolic pressure together with the systolic.' }),
        });
      } else if (systolic !== undefined && diastolic !== undefined && systolic <= diastolic) {
        ctx.addIssue({
          code: 'custom',
          path: ['systolic'],
          message: translate({ pt: 'A sistólica precisa ser maior que a diastólica.', en: 'Systolic pressure must be greater than diastolic pressure.' }),
        });
      }
    })
    .openapi({
      description:
        'Medidas tomadas na consulta: a pressão (sistólica e diastólica juntas, a sistólica maior), o peso ou os dois.',
    }),
);

export const completeAppointmentSchema = registry.register(
  'CompleteAppointmentRequest',
  z.strictObject({ startsAt: seenStartsAt, metrics: healthMetricsInput.optional(), record: visitRecordInput.optional() }),
);

export const cancelAppointmentSchema = registry.register(
  'CancelAppointmentRequest',
  z.strictObject({
    startsAt: seenStartsAt,
    reason: boundedText({ pt: 'O motivo', en: 'The reason' }, 0, 500, { multiline: true }).optional().openapi({
      description: 'Motivo do cancelamento; obrigatório para o médico.',
      example: 'Imprevisto de trabalho.',
    }),
  }),
);

export const rescheduleSchema = registry.register(
  'RescheduleRequest',
  z.strictObject({
    startsAt: seenStartsAt,
    newStartsAt: instant(
      { pt: 'Envie o startsAt de uma vaga da lista.', en: 'Send the startsAt of a slot from the list.' },
      'Início da nova vaga, como veio da lista de vagas aberta com `rescheduling`.',
    ),
  }),
);

export const person = z.object({ id: z.uuid(), fullName: z.string().openapi({ example: 'Ana Maria Silva' }) });

export const cancellationSchema = z
  .object({
    byRole: z.enum(cancellerRoles).openapi({
      description: 'Quem cancelou: paciente, médico, administrador (desativação) ou sistema.',
      example: 'patient',
    }),
    reason: z
      .string()
      .nullable()
      .openapi({ description: `Motivo informado; obrigatório quando o médico cancela.${translatedOnRead}` }),
    late: z.boolean().openapi({ description: 'Se o paciente cancelou uma confirmada dentro da janela da política.' }),
    cancelledAt: z.iso.datetime(),
  })
  .nullable()
  .openapi({ description: 'Dados do cancelamento; nulo enquanto não foi cancelado. Só as partes veem o motivo.' });

export const attendanceConfirmedAt = z.iso.datetime().nullable().openapi({
  description:
    'Quando o paciente confirmou que vai comparecer, pelo link do lembrete ou pelo app; nulo enquanto não confirmou. Volta a nulo se o agendamento for reagendado ou cancelado.',
  example: null,
});

export const visitProgressShape = {
  arrivedAt: z.iso.datetime().nullable().openapi({
    description: `Quando o médico registrou a chegada do paciente à unidade, no dia da consulta e a partir de ${ARRIVAL_WINDOW_MINUTES} minutos antes do início; nulo enquanto não chegou, se a chegada foi desfeita e sempre em exames.`,
    example: '2026-11-23T10:52:00.000Z',
  }),
  startedAt: z.iso.datetime().nullable().openapi({
    description:
      'Quando o médico iniciou o atendimento, sempre depois da chegada; nulo enquanto não iniciou e sempre em exames. Consulta confirmada com chegada e sem início está na sala de espera; com início, em atendimento.',
    example: null,
  }),
};

export const bookingActionsSchema = registry.register(
  'BookingActions',
  z
    .object({
      canCancel: z.boolean().openapi({
        description: 'Se o paciente ainda pode cancelar: consulta ou exame ativo que ainda não começou.',
        example: true,
      }),
      lateCancellation: z.boolean().openapi({
        description:
          'Se cancelar agora fica marcado como tardio: agendamento confirmado dentro da janela da política. O cliente avisa antes de confirmar.',
        example: false,
      }),
      cancelBlockedReason: z.enum(cancelBlockedReasons).nullable().openapi({
        description:
          'Por que não dá para cancelar: já começou ou o médico já registrou a chegada do paciente (`started`), ou já foi encerrado (`closed`). Nulo quando `canCancel` é verdadeiro.',
        example: null,
      }),
      canReschedule: z.boolean().openapi({
        description:
          'Se o paciente ainda pode reagendar: agendamento ativo que ainda não começou, fora da janela da política quando confirmado e com reagendamentos restantes.',
        example: true,
      }),
      rescheduleBlockedReason: z.enum(rescheduleBlockedReasons).nullable().openapi({
        description:
          'Por que não dá para reagendar: confirmado dentro da janela da política (`window_closed`), sem reagendamentos restantes (`limit`), já começou (`started`) ou já foi encerrado (`closed`). Nulo quando `canReschedule` é verdadeiro.',
        example: null,
      }),
      reschedulesLeft: z.int().nonnegative().openapi({
        description: 'Quantos reagendamentos ainda cabem pelo limite da política (`maxReschedules`).',
        example: 2,
      }),
      canConfirmAttendance: z.boolean().openapi({
        description:
          'Se o paciente pode confirmar presença: agendamento confirmado que ainda não começou e cuja presença ainda não foi confirmada.',
        example: true,
      }),
    })
    .openapi({ description: 'O que o paciente pode fazer, calculado pela política de agendamento.' }),
);

export const doctorActionsSchema = registry.register(
  'DoctorActions',
  z
    .object({
      canConfirm: z.boolean().openapi({
        description: 'Se o médico pode confirmar: pedido pendente que ainda não começou.',
        example: true,
      }),
      canCancel: z.boolean().openapi({
        description:
          'Se o médico pode cancelar, com motivo: pendente ou confirmada que ainda não começou e sem chegada registrada.',
        example: true,
      }),
      canComplete: z.boolean().openapi({
        description:
          'Se o médico pode concluir: confirmada que já começou e aguarda registro, ou cujo atendimento já foi iniciado, mesmo antes do horário.',
        example: false,
      }),
      canNoShow: z.boolean().openapi({
        description:
          'Se o médico pode registrar falta: confirmada que já começou, aguarda registro e não tem chegada registrada.',
        example: false,
      }),
      canMarkArrival: z.boolean().openapi({
        description: `Se o médico pode registrar a chegada: confirmada, sem chegada, no dia da consulta no fuso de São Paulo e a partir de ${ARRIVAL_WINDOW_MINUTES} minutos antes do início.`,
        example: false,
      }),
      canUndoArrival: z.boolean().openapi({
        description: 'Se o médico pode desfazer a chegada: confirmada, com chegada e sem atendimento iniciado.',
        example: false,
      }),
      canStart: z.boolean().openapi({
        description: 'Se o médico pode iniciar o atendimento: confirmada, com chegada e sem atendimento iniciado.',
        example: false,
      }),
    })
    .openapi({ description: 'O que o médico que atende a consulta pode fazer com ela.' }),
);

export const bookingEventSchema = z.object({
  type: z.enum(bookingEventTypes).openapi({ example: 'created' }),
  actorType: z.enum(bookingActorTypes).openapi({ example: 'patient' }),
  fromStatus: z.enum(bookingStatuses).nullable(),
  toStatus: z.enum(bookingStatuses).openapi({ example: 'pending' }),
  fromStartsAt: z.iso.datetime().nullable().openapi({ description: 'Horário anterior; só em `rescheduled`.' }),
  toStartsAt: z.iso.datetime().nullable().openapi({ description: 'Horário novo; só em `rescheduled`.' }),
  createdAt: z.iso.datetime(),
});

const healthMetricsSchema = registry.register(
  'HealthMetrics',
  z
    .object({
      systolic: metricFields.systolic.nullable(),
      diastolic: metricFields.diastolic.nullable(),
      weightKg: metricFields.weightKg.nullable(),
      recordedAt: z.iso.datetime().openapi({ description: 'Quando o médico registrou as medidas.' }),
    })
    .openapi({ description: 'Pressão e peso registrados ao concluir a consulta; o que não foi medido vem nulo.' }),
);

export const appointmentSchema = registry.register(
  'Appointment',
  z.object({
    id: z.uuid(),
    status: z.enum(bookingStatuses).openapi({
      description:
        'Situação da consulta. Pedido pendente cujo horário já chegou aparece como `expired`. Confirmada cujo horário já chegou continua `confirmed` até o médico concluir ou registrar a falta: nada é concluído automaticamente.',
      example: 'pending',
    }),
    visitType,
    startsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:00:00.000Z' }),
    endsAt: z.iso.datetime().openapi({ example: '2026-11-23T11:30:00.000Z' }),
    notes: z
      .string()
      .nullable()
      .openapi({ description: `Observações do paciente; só ele e o médico veem.${translatedOnRead}` }),
    patientInstructions: z.string().nullable().openapi({
      description: `Orientações do médico ao paciente, registradas na evolução da consulta; nulas quando não há. É o único campo da evolução que aparece aqui.${translatedOnRead}`,
      example: 'Beber bastante água e evitar sal.',
    }),
    patient: person,
    doctor: person.openapi({ example: { id: '019a8f2e-7c41-7d2a-9b1e-3f5a6c7d8e9f', fullName: 'Dr. Carlos Mendes' } }),
    specialty: specialtyRefSchema,
    unit: doctorSchema.shape.unit,
    attendanceConfirmedAt,
    ...visitProgressShape,
    cancellation: cancellationSchema,
    createdAt: z.iso.datetime(),
    patientActions: nullableRef(bookingActionsSchema).openapi({
      description: 'O que o paciente pode fazer, pela política de agendamento; nulo quando quem vê é o médico.',
    }),
    doctorActions: nullableRef(doctorActionsSchema).openapi({
      description: 'O que o médico que atende a consulta pode fazer; nulo quando quem vê é o paciente.',
    }),
    metrics: nullableRef(healthMetricsSchema).openapi({
      description: 'Medidas registradas ao concluir a consulta; nulo quando não houve registro.',
    }),
    ...ratingStateShape,
    events: z
      .array(bookingEventSchema)
      .openapi({ description: 'Histórico da consulta, do mais antigo para o mais novo.' }),
  }),
);

export type BookAppointmentInput = z.infer<typeof bookAppointmentSchema>;
export type SeenAppointmentInput = z.infer<typeof confirmAppointmentSchema>;
export type CompleteAppointmentInput = z.infer<typeof completeAppointmentSchema>;
export type HealthMetricsInput = z.infer<typeof healthMetricsInput>;
export type CancelAppointmentInput = z.infer<typeof cancelAppointmentSchema>;
export type RescheduleInput = z.infer<typeof rescheduleSchema>;
export type Appointment = z.infer<typeof appointmentSchema>;
