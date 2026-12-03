import { Router, type RequestHandler } from 'express';
import { conflictResponse, errorResponse, forbiddenResponse, notFoundResponse } from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { rescheduleSchema } from '../appointments/appointments.model.js';
import { identityRequirementDoc, patientConflict, rescheduleConflicts, sameSlotResponse } from '../bookings/bookings.messages.js';
import { MAX_AVAILABILITY_DAYS } from '../doctors/doctors.model.js';
import type { ExamBookingsController } from './exam-bookings.controller.js';
import {
  examBookingNotFound,
  examConflicts,
  examOfferNotFound,
  outsideExamAvailability,
} from './exam-bookings.messages.js';
import {
  bookExamSchema,
  cancelExamSchema,
  examAvailabilityQuery,
  examAvailabilitySchema,
  examBookingSchema,
} from './exam-bookings.model.js';

const path = '/api/exam-bookings';

documentOperation({
  method: 'get',
  path: '/api/exam-availability',
  operationId: 'getExamAvailability',
  tag: tags.scheduling.name,
  summary: 'List the slots of an exam at a unit',
  description: `Slots of the exam at the unit between \`from\` and \`to\` (São Paulo dates, up to ${MAX_AVAILABILITY_DAYS} days at a time), grouped by day. Each slot lasts as long as the exam type and starts when the unit opens, in steps of that duration, fitting entirely within the day's hours. \`remaining\` is how many places still fit in the slot: the offer capacity minus the confirmed exams that occupy it, counted by time overlap. Slots with no place left, before the minimum notice or after the horizon of the booking policy are not listed, and days without slots are left out. An inactive or nonexistent unit, exam type or offer responds \`NOT_FOUND\`. To book, send the \`startsAt\` you received, without building the time on the client. On the reschedule screen, send \`rescheduling\` with the exam id: it stops occupying a place in the list, and its current time counts that place as free. Limit: 120 requests per minute per IP.`,
  query: examAvailabilityQuery,
  success: { status: 200, description: 'Days with free slots.', schema: examAvailabilitySchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(examOfferNotFound) },
});

documentOperation({
  method: 'post',
  path,
  operationId: 'bookExam',
  tag: tags.scheduling.name,
  summary: 'Book an exam',
  description: `Books the exam for the logged-in patient, which starts as confirmed (\`confirmed\`) and gets a public code (\`EX-\` and six letters or digits) to present at the unit. \`startsAt\` must be the start of a slot returned by \`GET /api/exam-availability\`; the end comes from the current duration of the exam type. The exam takes the lowest free place in the slot, up to the offer capacity. The policy limits on future active bookings apply to every patient, without exception: at most \`maxActiveExams\` exams and \`maxActiveBookings\` bookings counting appointments and exams together (\`ACTIVE_LIMIT\`). If the last place is contested at the same time, only one patient succeeds; the others receive \`NO_CAPACITY\`. With \`examRequestId\`, the exam fulfills, in the same transaction, an open exam request of the patient (see \`GET /api/patient/care-plan\`), which must be for the same exam type; a request that belongs to someone else, is already booked or is for another type responds \`EXAM_REQUEST_UNAVAILABLE\` and nothing is saved. Two simultaneous bookings for the same request: only one succeeds. Limit: 60 requests per minute per IP.`,
  body: bookExamSchema,
  success: { status: 201, description: 'Exam booked.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examOfferNotFound),
    409: conflictResponse(examConflicts.noCapacity, patientConflict),
    422: errorResponse('Nonexistent slot (`OUTSIDE_AVAILABILITY`), unit closed on the day (`UNIT_CLOSED`), active bookings limit (`ACTIVE_LIMIT`) or exam request that is not open (`EXAM_REQUEST_UNAVAILABLE`). ' + identityRequirementDoc, {
      message: outsideExamAvailability.message,
      code: outsideExamAvailability.code,
      fields: { [outsideExamAvailability.field]: outsideExamAvailability.message },
    }),
  },
});

documentOperation({
  method: 'get',
  path: `${path}/{id}`,
  operationId: 'getExamBooking',
  tag: tags.scheduling.name,
  summary: 'Get an exam',
  description:
    'Exam detail with unit, exam type and preparation instructions, public code, notes, cancellation and history. Opens only for its patient; for everyone else, it responds as nonexistent. Limit: 120 requests per minute per IP.',
  params: idParams,
  success: { status: 200, description: 'Exam.', schema: examBookingSchema },
  errors: { 403: forbiddenResponse, 404: notFoundResponse(examBookingNotFound) },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/cancel`,
  operationId: 'cancelExamBooking',
  tag: tags.scheduling.name,
  summary: 'Cancel an exam',
  description:
    'Cancels a confirmed exam that has not started yet and frees the place in the slot. Only its patient can cancel it. Send in `startsAt` the start the screen was showing: if the exam changed, has already started or has already ended, the response is `INVALID_STATE` and nothing changes. Within the policy window (`examLateWindowHours`), the cancellation is marked as late. Responds with the updated detail; for other users, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: cancelExamSchema,
  success: { status: 200, description: 'Exam cancelled.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examBookingNotFound),
    409: conflictResponse(examConflicts.invalidState),
  },
});

documentOperation({
  method: 'post',
  path: `${path}/{id}/reschedule`,
  operationId: 'rescheduleExamBooking',
  tag: tags.scheduling.name,
  summary: 'Reschedule an exam',
  description:
    'Changes the time of a confirmed exam that has not started yet, on the same row and in a single transaction: the exam stays confirmed and keeps the same code, `reschedule_count` increases and the `rescheduled` event stores the previous and the new time. The exam keeps its current place (lane) if it is free at the new time; otherwise, it takes the lowest free place, up to the offer capacity. The old place is only freed if the new one is guaranteed. Only its patient can reschedule it. Send in `startsAt` the start the screen was showing (if it changed, the response is `INVALID_STATE`) and in `newStartsAt` the start of a slot returned by `GET /api/exam-availability?rescheduling={id}`, in which the exam itself does not occupy a place. Within the policy window (`examLateWindowHours`) the exam cannot be rescheduled (`RESCHEDULE_WINDOW_CLOSED`), only cancelled, and each exam accepts up to `maxReschedules` reschedules (`RESCHEDULE_LIMIT`). Errors about the new slot come in `fields.newStartsAt`. Responds with the updated detail; for other users, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: rescheduleSchema,
  success: { status: 200, description: 'Exam rescheduled.', schema: examBookingSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(examBookingNotFound),
    409: conflictResponse(
      examConflicts.noCapacity,
      patientConflict,
      rescheduleConflicts.windowClosed,
      rescheduleConflicts.limit,
      examConflicts.notReschedulable,
    ),
    422: sameSlotResponse,
  },
});

interface ExamBookingsRouterDeps {
  controller: ExamBookingsController;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createExamBookingsRouter({ controller, requireAuth, requirePatient }: ExamBookingsRouterDeps): Router {
  const readLimit = limitRequests(120);
  const writeLimit = limitRequests(60);
  const patientOnly = [noStore, requireAuth, requirePatient];
  const router = Router();
  router.get('/api/exam-availability', readLimit, ...patientOnly, controller.availability);
  router.post(path, writeLimit, ...patientOnly, controller.book);
  router.get(`${path}/:id`, readLimit, ...patientOnly, controller.detail);
  router.post(`${path}/:id/cancel`, writeLimit, ...patientOnly, controller.cancel);
  router.post(`${path}/:id/reschedule`, writeLimit, ...patientOnly, controller.reschedule);
  return router;
}
