import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  fieldErrorExample,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { authOf, guarded, noStore } from '../../middleware/auth.js';
import { HOUR } from '../../lib/time.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import {
  identityRequirementDoc,
  notStarted,
  patientConflict,
  rescheduleConflicts,
  sameSlotResponse,
} from '../bookings/bookings.messages.js';
import { doctorNotFound } from '../doctors/doctors.messages.js';
import type { AppointmentsController } from './appointments.controller.js';
import { visitRecordRules } from '../visit-records/visit-records.messages.js';
import { appointmentConflicts, appointmentNotFound, appointmentRules } from './appointments.messages.js';
import {
  appointmentSchema,
  bookAppointmentSchema,
  cancelAppointmentSchema,
  completeAppointmentSchema,
  confirmAppointmentSchema,
  recordAppointmentSchema,
  rescheduleSchema,
} from './appointments.model.js';

const path = '/api/appointments';
const PATIENT_ACTIONS_PER_HOUR = 30;
const { outsideAvailability, reasonRequired } = appointmentRules;

documentOperation({
  method: 'post',
  path,
  operationId: 'bookAppointment',
  tag: tags.scheduling.name,
  summary: 'Request an appointment',
  description: `Creates the logged-in patient's appointment request, which starts as pending (\`pending\`) until the doctor confirms, and notifies the doctor. \`startsAt\` must be the start of a slot returned by \`GET /api/doctors/{id}/availability\`; the end comes from the doctor's current appointment duration (the one the doctor chose or, with no choice, the one from the primary specialty), the same for all of the doctor's specialties. The stored unit is the one from the doctor's profile; the stored specialty is the one chosen in \`specialtyId\`, which must be one of the doctor's active specialties (\`SPECIALTY_MISMATCH\`). The policy limits on future active bookings apply to every patient, with no exceptions: at most \`maxActiveAppointments\` appointments and \`maxActiveBookings\` bookings counting appointments and exams together (\`ACTIVE_LIMIT\`). If two people request the same slot at the same time, only one succeeds; the other receives \`SLOT_TAKEN\`. With \`followUpId\`, the appointment fulfills, in the same transaction, an open suggested follow-up of the patient (see \`GET /api/patient/care-plan\`): the type must be \`follow_up\` (\`FOLLOW_UP_VISIT_TYPE\`) and the specialty must be the follow-up's; a follow-up that belongs to someone else, is already booked or is for another specialty responds \`FOLLOW_UP_UNAVAILABLE\` and nothing is stored. Limit: 60 requests per minute per IP.`,
  body: bookAppointmentSchema,
  success: { status: 201, description: 'Request created.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(doctorNotFound),
    409: conflictResponse(appointmentConflicts.slotTaken, patientConflict),
    422: errorResponse(
      'Nonexistent slot (`OUTSIDE_AVAILABILITY`), unit closed on that day (`UNIT_CLOSED`), active bookings limit (`ACTIVE_LIMIT`), specialty the doctor does not cover (`SPECIALTY_MISMATCH`), appointment with oneself (`SELF_BOOKING`), suggested follow-up that is not open (`FOLLOW_UP_UNAVAILABLE`), follow-up appointment with another type (`FOLLOW_UP_VISIT_TYPE`), follow-up with a doctor the patient never had a completed appointment with, without a suggested follow-up (`FOLLOW_UP_WITHOUT_VISIT`), or first visit with a doctor the patient already had a completed appointment with (`FIRST_VISIT_AFTER_VISIT`). ' + identityRequirementDoc,
      {
        message: outsideAvailability.message,
        code: outsideAvailability.code,
        fields: { [outsideAvailability.field]: outsideAvailability.message },
      },
    ),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/{id}`,
  operationId: 'getAppointment',
  tag: tags.scheduling.name,
  summary: 'View an appointment',
  description:
    'Appointment detail with patient, doctor, specialty, unit, notes and history. It opens only for the appointment\'s patient and for the doctor who sees it; for everyone else, it responds as nonexistent. Limit: 120 requests per minute per IP.',
  params: idParams,
  success: { status: 200, description: 'Appointment.', schema: appointmentSchema },
  errors: {
    403: { ...forbiddenResponse, description: 'The account has neither a patient nor a doctor profile (`FORBIDDEN`).' },
    404: notFoundResponse(appointmentNotFound),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/cancel`,
  operationId: 'cancelAppointment',
  tag: tags.scheduling.name,
  summary: 'Cancel an appointment',
  description:
    'Cancels a pending or confirmed appointment that has not started yet and notifies the other party after the commit: the doctor receives `appointment_cancelled_by_patient` and the patient receives `appointment_cancelled`. The appointment\'s patient can cancel, with an optional reason, and so can the doctor who sees it, with a required reason. Send in `startsAt` the start that the screen was showing: if the appointment changed, has already started or has already been closed, the response is `INVALID_STATE` and nothing changes. The patient can cancel a confirmed appointment within the policy window (`appointmentLateWindowHours`), and the cancellation is flagged as late. The slot becomes free again. Responds with the updated detail; for other users, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: cancelAppointmentSchema,
  success: { status: 200, description: 'Appointment cancelled.', schema: appointmentSchema },
  errors: {
    403: { ...forbiddenResponse, description: 'The account has neither a patient nor a doctor profile (`FORBIDDEN`).' },
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(appointmentConflicts.invalidState),
    422: errorResponse('The doctor did not provide the reason (`REASON_REQUIRED`).', {
      message: reasonRequired.message,
      code: reasonRequired.code,
      fields: { [reasonRequired.field]: reasonRequired.message },
    }),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/confirm`,
  operationId: 'confirmAppointment',
  tag: tags.doctor.name,
  summary: 'Confirm an appointment',
  description:
    'Confirms a pending request (`pending`) that has not started yet, records the `confirmed` event with the doctor as the author and, after the commit, notifies the patient with `appointment_confirmed`. Only the doctor who sees the appointment can confirm it. Send in `startsAt` the start that the screen was showing: if the patient rescheduled or cancelled, if the appointment has already been confirmed or if the time has already arrived, the response is `INVALID_STATE` and nothing changes. An outdated time, an appointment that has already started and an expired request all respond with this same code; there is no `NOT_STARTED` or `EXPIRED` on this route. Responds with the updated detail; for other doctors, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: confirmAppointmentSchema,
  success: { status: 200, description: 'Appointment confirmed.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: {
      ...conflictResponse(appointmentConflicts.notConfirmable),
      description:
        'The `startsAt` sent is outdated, the appointment has already been confirmed or cancelled, has already started or the request has expired (`INVALID_STATE`).',
    },
  },
});

const outcomes = [
  {
    action: 'complete',
    operationId: 'completeAppointment',
    summary: 'Complete an appointment',
    status: 'completed',
    done: 'Appointment completed.',
    body: completeAppointmentSchema,
    extra:
      ' In `metrics`, the doctor can record blood pressure (systolic and diastolic together), weight or both, stored in the same transaction as the completion; if the completion is rejected, nothing is stored. The measurements appear in the appointment detail and on the patient\'s home cards, and never go to logs, audit or notifications. In `record`, the doctor can store, in the same transaction, the visit record: the clinical progress note (complaint, findings, assessment with up to 3 ICD-10 codes and plan, private to doctors, and instructions, which the patient sees in the appointment detail; each code is added by default to the patient\'s problem list, without duplicating an active problem with the same code, `ICD_CODE_UNAVAILABLE` if the code does not exist), up to 10 requested exams, one per active exam type (`EXAM_TYPE_UNAVAILABLE`), and a suggested follow-up in 7 to 365 days in the same specialty. The patient receives `exam_requested` and `follow_up_suggested` after the commit. The progress note can be edited for 24 hours at `PATCH /api/appointments/{id}/record/note`.',
    unprocessable: {
      422: errorResponse(
        'One of the requested exams is not active in the catalog (`EXAM_TYPE_UNAVAILABLE`) or an ICD-10 code does not exist (`ICD_CODE_UNAVAILABLE`); nothing is stored.',
        fieldErrorExample(visitRecordRules.examTypeUnavailable),
      ),
    },
  },
  {
    action: 'no-show',
    operationId: 'recordAppointmentNoShow',
    summary: 'Record a no-show for an appointment',
    status: 'no_show',
    done: 'No-show recorded.',
    body: recordAppointmentSchema,
    extra: '',
    unprocessable: {},
  },
] as const;

for (const { action, operationId, summary, status, done, body, extra, unprocessable } of outcomes) {
  documentOperation({
    method: 'post',
    path: `${path}/{id}/${action}`,
    operationId,
    tag: tags.doctor.name,
    summary,
    description: `Changes a confirmed appointment (\`confirmed\`) that has already started to \`${status}\` and records the \`${status}\` event with the doctor as the author; nobody is notified about the status change. Only the doctor who sees the appointment can record it, and only from the start time onward. No appointment is completed automatically: a confirmed appointment whose time has passed stays awaiting a record until the doctor completes it or records the no-show. Send in \`startsAt\` the start that the screen was showing: if the appointment is confirmed with that time but has not started yet, the response is \`NOT_STARTED\`; if the time changed, if it is not confirmed or if it has already been completed or marked as a no-show, the response is \`INVALID_STATE\`. In both cases nothing changes. Completion and no-show compete for the same appointment, and only the first one counts.${extra} Responds with the updated detail; for other doctors, it responds as nonexistent. Limit: 60 requests per minute per IP.`,
    params: idParams,
    body,
    success: { status: 200, description: done, schema: appointmentSchema },
    errors: {
      403: forbiddenResponse,
      404: notFoundResponse(appointmentNotFound),
      409: {
        ...conflictResponse(appointmentConflicts.notRecordable, notStarted),
        description:
          'The `startsAt` sent is outdated, the appointment is not confirmed or has already been recorded (`INVALID_STATE`), or it has not started yet (`NOT_STARTED`).',
      },
      ...unprocessable,
    },
  });
}

documentOperation({
  method: 'post',
  path: `${path}/{id}/reschedule`,
  operationId: 'rescheduleAppointment',
  tag: tags.scheduling.name,
  summary: 'Reschedule an appointment',
  description:
    'Changes the time of a pending or confirmed appointment that has not started yet, on the same row and in a single transaction: the appointment goes back to pending (`pending`) until the doctor confirms again, `reschedule_count` increases, the `rescheduled` event stores the previous and the new time, and the doctor receives `appointment_rescheduled` after the commit. The old slot is only freed if the new one is secured. Only the appointment\'s patient can reschedule. Send in `startsAt` the start that the screen was showing (if it changed, the response is `INVALID_STATE`) and in `newStartsAt` the start of a slot returned by `GET /api/doctors/{id}/availability?rescheduling={id}`, in which the appointment itself does not occupy the schedule. A confirmed appointment within the policy window (`appointmentLateWindowHours`) cannot be rescheduled (`RESCHEDULE_WINDOW_CLOSED`), only cancelled, and each appointment accepts up to `maxReschedules` reschedules (`RESCHEDULE_LIMIT`). Errors about the new slot come in `fields.newStartsAt`. Responds with the updated detail; for other users, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: rescheduleSchema,
  success: { status: 200, description: 'Appointment rescheduled.', schema: appointmentSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(appointmentNotFound),
    409: conflictResponse(
      rescheduleConflicts.windowClosed,
      rescheduleConflicts.limit,
      appointmentConflicts.slotTaken,
      patientConflict,
      appointmentConflicts.notReschedulable,
    ),
    422: sameSlotResponse,
  },
});

interface AppointmentsRouterDeps {
  controller: AppointmentsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createAppointmentsRouter({
  controller,
  requireAuth,
  requirePatient,
  requireDoctor,
}: AppointmentsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const patientActionLimit = limitRequests(PATIENT_ACTIONS_PER_HOUR, HOUR, {
    keyGenerator: (req) => authOf(req).user.id,
    skip: (req) => !authOf(req).user.roles.includes('patient'),
  });
  const router = Router();
  router.post(path, writeLimit, ...guarded(requireAuth, requirePatient), patientActionLimit, controller.book);
  router.get(`${path}/:id`, readLimit, noStore, requireAuth, controller.detail);
  router.post(`${path}/:id/confirm`, writeLimit, ...guarded(requireAuth, requireDoctor), controller.confirm);
  router.post(`${path}/:id/cancel`, writeLimit, noStore, requireAuth, patientActionLimit, controller.cancel);
  router.post(`${path}/:id/complete`, writeLimit, ...guarded(requireAuth, requireDoctor), controller.complete);
  router.post(`${path}/:id/no-show`, writeLimit, ...guarded(requireAuth, requireDoctor), controller.noShow);
  router.post(
    `${path}/:id/reschedule`,
    writeLimit,
    ...guarded(requireAuth, requirePatient),
    patientActionLimit,
    controller.reschedule,
  );
  return router;
}
