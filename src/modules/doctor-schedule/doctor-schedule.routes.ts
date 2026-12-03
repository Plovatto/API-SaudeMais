import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import type { DoctorScheduleController } from './doctor-schedule.controller.js';
import { MAX_BOOKING_HORIZON_DAYS } from '../catalog/catalog.model.js';
import { scheduleMessages } from './doctor-schedule.messages.js';
import {
  createdTimeOffSchema,
  createTimeOffSchema,
  savedScheduleSchema,
  saveScheduleSchema,
  scheduleSchema,
  timeOffParams,
  timeOffSchema,
} from './doctor-schedule.model.js';

const path = '/api/doctor/schedule';
const timeOffPath = '/api/doctor/time-off';
const profileMissing = notFoundResponse(scheduleMessages.profileMissing);
const { pastDate, tooFar } = scheduleMessages;

documentOperation({
  method: 'get',
  path,
  operationId: 'getDoctorSchedule',
  tag: tags.doctor.name,
  summary: 'View the weekly schedule',
  description:
    'The 7 days of the week of the logged-in doctor, with the service ranges in minutes since 00:00, the hours of their unit and the duration of each appointment. With no saved schedule, all days come inactive and with no ranges. Without a duration of their own, the specialty duration applies (`isSpecialtyDefault`). Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Doctor schedule.', schema: scheduleSchema },
  errors: { 403: forbiddenResponse, 404: profileMissing },
});

documentOperation({
  method: 'put',
  path,
  operationId: 'saveDoctorSchedule',
  tag: tags.doctor.name,
  summary: 'Save the weekly schedule',
  description:
    'Replaces the entire schedule at once: send the 7 days, each with `isActive` and the ranges in minutes since 00:00 (from 0 to 1440, start before end). An inactive day keeps its ranges and generates no slots. The ranges of a day cannot overlap, but they can touch each other, and they must fit within the hours of the doctor\'s unit. `appointmentDurationMin` changes the duration of the next slots and appointments (15, 20, 30, 45 or 60 minutes); `null` goes back to the specialty duration and, without the field, nothing changes. Appointments already booked keep their time. No appointment is cancelled: `warnings` lists the future appointments that ended up outside the new ranges. Limit: 30 requests per minute per IP.',
  body: saveScheduleSchema,
  success: { status: 200, description: 'Schedule saved.', schema: savedScheduleSchema },
  errors: {
    403: forbiddenResponse,
    404: profileMissing,
    422: errorResponse('Overlapping ranges (`OVERLAP`) or outside the unit hours (`OUTSIDE_UNIT_HOURS`).', {
      message: scheduleMessages.overlap.message,
      code: scheduleMessages.overlap.code,
      fields: { 'days.1.ranges.1': scheduleMessages.overlap.message },
    }),
  },
});

documentOperation({
  method: 'get',
  path: timeOffPath,
  operationId: 'listDoctorTimeOff',
  tag: tags.doctor.name,
  summary: 'List days off and blocks',
  description:
    'The blocked days of the logged-in doctor, from today onward, in date order. A blocked day generates no slots. Limit: 120 requests per minute per IP.',
  success: { status: 200, description: 'Blocked days.', schema: z.array(timeOffSchema) },
  errors: { 403: forbiddenResponse, 404: profileMissing },
});

documentOperation({
  method: 'post',
  path: timeOffPath,
  operationId: 'createDoctorTimeOff',
  tag: tags.doctor.name,
  summary: 'Block a day',
  description:
    `Blocks an entire day, from today up to ${MAX_BOOKING_HORIZON_DAYS} days ahead, even beyond the booking deadline, with an optional reason of up to 80 characters. Patients stop seeing slots on that day and cannot book or reschedule to it (\`OUTSIDE_AVAILABILITY\`). No appointment is cancelled: \`warnings\` lists the pending or confirmed appointments already booked on that day. Limit: 30 requests per minute per IP.`,
  body: createTimeOffSchema,
  success: { status: 201, description: 'Day blocked.', schema: createdTimeOffSchema },
  errors: {
    403: forbiddenResponse,
    404: profileMissing,
    409: conflictResponse(scheduleMessages.timeOffExists),
    422: errorResponse(
      `Date is in the past (\`PAST_DATE\`) or is more than ${MAX_BOOKING_HORIZON_DAYS} days away (\`DATE_TOO_FAR\`).`,
      { message: tooFar.message, code: tooFar.code, fields: { [tooFar.field]: tooFar.message } },
    ),
  },
});

documentOperation({
  method: 'delete',
  path: `${timeOffPath}/{date}`,
  operationId: 'deleteDoctorTimeOff',
  tag: tags.doctor.name,
  summary: 'Unblock a day',
  description:
    'Removes the block on today or on a future day, which goes back to generating slots from the weekly schedule. Limit: 30 requests per minute per IP.',
  params: timeOffParams,
  success: { status: 204, description: 'Day unblocked.' },
  errors: {
    403: forbiddenResponse,
    404: errorResponse('Doctor without a profile or day not blocked (`NOT_FOUND`).', {
      message: scheduleMessages.timeOffMissing,
      code: 'NOT_FOUND',
    }),
    422: errorResponse('Date is in the past (`PAST_DATE`).', {
      message: pastDate.message,
      code: pastDate.code,
      fields: { [pastDate.field]: pastDate.message },
    }),
  },
});

interface DoctorScheduleRouterDeps {
  controller: DoctorScheduleController;
  requireAuth: RequestHandler;
  requireDoctor: RequestHandler;
}

export function createDoctorScheduleRouter({ controller, requireAuth, requireDoctor }: DoctorScheduleRouterDeps): Router {
  const doctor = (limit: number) => [
    limitRequests(limit),
    noStore,
    requireAuth,
    requireDoctor,
  ];
  const router = Router();
  router.get(path, ...doctor(120), controller.schedule);
  router.put(path, ...doctor(30), controller.save);
  router.get(timeOffPath, ...doctor(120), controller.timeOff);
  router.post(timeOffPath, ...doctor(30), controller.block);
  router.delete(`${timeOffPath}/:date`, ...doctor(30), controller.unblock);
  return router;
}
