import { z } from 'zod';
import type { Locale } from '../../../lib/locale.js';
import { translate } from '../../../lib/messages.js';
import { addCivilDays, formatCivilDay } from '../../../lib/time.js';
import { seenStartsAt } from '../../appointments/appointments.model.js';
import { agendaTabs, type DoctorAppointmentPage } from '../../doctor-agenda/doctor-agenda.model.js';
import { createTimeOffSchema } from '../../doctor-schedule/doctor-schedule.model.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { untrusted } from '../assistant.untrusted.js';
import { buttonsCard, listCard, navigateButton } from './cards.js';
import { clinicDay, displayOf, localDay, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { proposal, successCard } from './results.js';
import { MAX_SEARCH_DAYS } from './slots.js';
import {
  emptyTexts,
  fieldLabels,
  itemTexts,
  listTitles,
  proposalTitles,
  resultTexts,
  resultTitles,
  statusLabels,
  visitTypeLabels,
} from './texts.js';

const DOCTOR = ['doctor'] as const;
const HELP = ['help'] as const;
const AGENDA_SHOWN = 20;
const PATIENT_MATCHES = 50;
const PATIENTS_SHOWN = 5;

const appointmentStatuses = ['confirm', 'complete', 'no_show'] as const;
type AppointmentStatusChange = (typeof appointmentStatuses)[number];

type AgendaItem = DoctorAppointmentPage['items'][number];
type AgendaTab = (typeof agendaTabs)[number];

const ALLOWED: Record<AppointmentStatusChange, 'canConfirm' | 'canComplete' | 'canNoShow'> = {
  confirm: 'canConfirm',
  complete: 'canComplete',
  no_show: 'canNoShow',
};

const statusChangeArgs = z.object({ appointmentId: z.uuid(), status: z.enum(appointmentStatuses), startsAt: seenStartsAt });
const timeOffArgs = createTimeOffSchema;

function agendaPeriod(today: string, from: string | undefined, to: string | undefined) {
  const start = from ?? today;
  const last = addCivilDays(start, MAX_SEARCH_DAYS - 1);
  const end = !to || to < start ? start : to;
  return { from: start, to: end > last ? last : end };
}

function agendaSummary({ id, startsAt, status, patient, visitType, specialty, actions }: AgendaItem) {
  return {
    id,
    startsAt: localOf(startsAt),
    status,
    patient: { id: patient.id, name: untrusted(patient.fullName) },
    visitType,
    specialty: specialty.name,
    canConfirm: actions.canConfirm,
    canComplete: actions.canComplete,
    canNoShow: actions.canNoShow,
  };
}

function agendaItem({ id, startsAt, status, patient, visitType }: AgendaItem, locale: Locale) {
  return {
    id,
    title: patient.fullName,
    subtitle: displayOf(startsAt, locale),
    meta: translate(visitTypeLabels[visitType], locale),
    badge: { label: translate(statusLabels[status], locale), tone: 'neutral' as const },
    buttons: [navigateButton('doctor.patient', locale, patient.id)],
  };
}

type Services = Pick<HelpServices, 'doctorAgenda' | 'appointments' | 'doctorSchedule'>;

export function registerDoctorTools(registry: ToolRegistry, { doctorAgenda, appointments, doctorSchedule }: Services): void {
  const doctorAgendaTool: AssistantTool<{
    from?: string | undefined;
    to?: string | undefined;
    tab?: AgendaTab | undefined;
    patientName?: string | undefined;
  }> = {
    name: 'doctor_agenda',
    description: `Appointments of the doctor in a period of up to ${MAX_SEARCH_DAYS} days (default: today), optionally by agenda tab or patient name.`,
    args: z.object({
      from: localDay.optional(),
      to: localDay.optional(),
      tab: z.enum(agendaTabs).optional().describe('pending, confirmed, awaiting (record pending), history or all (default).'),
      patientName: z.string().trim().min(2).max(80).optional(),
    }),
    roles: DOCTOR,
    modes: HELP,
    run: async ({ from, to, tab, patientName }, { userId, now, locale }) => {
      const period = agendaPeriod(clinicDay(now), from, to);
      const page = await doctorAgenda.page(userId, {
        tab: tab ?? 'all',
        ...period,
        page: 1,
        pageSize: AGENDA_SHOWN,
        ...(patientName && { search: patientName }),
      });
      return {
        response: { period, total: page.total, items: page.items.map(agendaSummary) },
        cards: [
          listCard(listTitles.agenda, emptyTexts.agenda, page.items.map((item) => agendaItem(item, locale)), locale),
          buttonsCard([navigateButton('doctor.agenda', locale)]),
        ],
      };
    },
  };

  const proposeStatus: AssistantTool<{ appointmentId: string; status: AppointmentStatusChange }> = {
    name: 'propose_appointment_status',
    description:
      'Propose confirming a pending request (confirm), completing a started appointment without a visit record (complete) or recording a no-show (no_show). The doctor confirms on a card.',
    args: z.object({ appointmentId: z.uuid(), status: z.enum(appointmentStatuses) }),
    roles: DOCTOR,
    modes: HELP,
    run: async ({ appointmentId, status }, { userId, locale }) => {
      const appointment = await appointments.detail(appointmentId, { userId, roles: ['doctor'] });
      if (!appointment.doctorActions?.[ALLOWED[status]]) {
        return { response: { error: 'not_allowed_now', currentStatus: appointment.status } };
      }
      return {
        response: { proposed: true, awaitingUserConfirmation: true },
        pendingAction: proposal(
          'appointment_status',
          { appointmentId, status, startsAt: appointment.startsAt },
          proposalTitles[status],
          [
            [fieldLabels.patient, appointment.patient.fullName],
            [fieldLabels.when, displayOf(appointment.startsAt, locale)],
            [fieldLabels.visitType, appointment.visitType ? translate(visitTypeLabels[appointment.visitType], locale) : null],
          ],
          locale,
        ),
      };
    },
  };

  const proposeTimeOff: AssistantTool<{ date: string; reason?: string | undefined }> = {
    name: 'propose_time_off',
    description:
      'Propose blocking a whole day of the doctor agenda (time off). Appointments already booked that day are not cancelled. The doctor confirms on a card.',
    args: z.object({ date: localDay, reason: createTimeOffSchema.shape.reason }),
    roles: DOCTOR,
    modes: HELP,
    run: async ({ date, reason }, { userId, now, locale }) => {
      if (date < clinicDay(now)) return { response: { error: 'past_date' } };
      const [blocked, booked] = await Promise.all([
        doctorSchedule.timeOff(userId),
        doctorAgenda.page(userId, { tab: 'all', from: date, to: date, page: 1, pageSize: 1 }),
      ]);
      if (blocked.some((entry) => entry.date === date)) return { response: { error: 'already_blocked' } };
      return {
        response: { proposed: true, awaitingUserConfirmation: true, appointmentsThatDay: booked.total },
        pendingAction: proposal(
          'time_off',
          { date, ...(reason && { reason }) },
          proposalTitles.timeOff,
          [
            [fieldLabels.date, formatCivilDay(date, locale)],
            [fieldLabels.reason, reason],
          ],
          locale,
        ),
      };
    },
  };

  const openPatientChart: AssistantTool<{ patientName: string }> = {
    name: 'open_patient_chart',
    description:
      'Offer a button that opens the history of a patient from the doctor agenda, found by name. It never reads the chart.',
    args: z.object({ patientName: z.string().trim().min(2).max(80) }),
    roles: DOCTOR,
    modes: HELP,
    run: async ({ patientName }, { userId, locale }) => {
      const page = await doctorAgenda.page(userId, {
        tab: 'all',
        search: patientName,
        page: 1,
        pageSize: PATIENT_MATCHES,
      });
      const patients = [...new Map(page.items.map(({ patient }) => [patient.id, patient.fullName])).entries()].slice(
        0,
        PATIENTS_SHOWN,
      );
      if (patients.length === 0) return { response: { error: 'patient_not_in_agenda' } };
      return {
        response: { patients: patients.map(([id, name]) => ({ id, name: untrusted(name) })) },
        cards: [
          buttonsCard(
            patients.map(([id, name]) => ({
              ...navigateButton('doctor.patient', locale, id),
              label: translate(itemTexts.historyOf(name), locale),
            })),
          ),
        ],
      };
    },
  };

  registry
    .register(doctorAgendaTool)
    .register(proposeStatus)
    .register(proposeTimeOff)
    .register(openPatientChart)
    .registerExecutor({
      tool: 'appointment_status',
      args: statusChangeArgs,
      roles: DOCTOR,
      execute: async ({ appointmentId, status, startsAt }, { userId, locale, ip }) => {
        const seen = { startsAt };
        const actor = { actorId: userId, ip };
        const changed =
          status === 'confirm'
            ? await appointments.confirm(appointmentId, userId, seen)
            : await appointments.record(appointmentId, actor, status === 'complete' ? 'completed' : 'no_show', seen);
        return successCard(
          resultTitles[status],
          locale,
          [changed.patient.fullName, displayOf(changed.startsAt, locale)],
          [navigateButton('doctor.agenda', locale)],
        );
      },
    })
    .registerExecutor({
      tool: 'time_off',
      args: timeOffArgs,
      roles: DOCTOR,
      execute: async (input, { userId, locale, ip }) => {
        const created = await doctorSchedule.block(userId, input, { actorId: userId, ip });
        return successCard(
          resultTitles.timeOff,
          locale,
          [
            formatCivilDay(created.date, locale),
            ...(created.warnings.length > 0 ? [resultTexts.timeOffWarnings(created.warnings.length)] : []),
          ],
          [navigateButton('doctor.availability', locale)],
        );
      },
    });
}
