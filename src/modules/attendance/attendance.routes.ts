import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  forbiddenResponse,
  notFoundResponse,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import { documentOperation } from '../../docs/operation.js';
import { publicSecurity } from '../../docs/registry.js';
import { tags } from '../../docs/tags.js';
import { idParams } from '../../lib/params.js';
import { MINUTE } from '../../lib/time.js';
import { authOf, guarded, noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import {
  attendanceLinkExpired,
  attendanceNotConfirmable,
  bookingNotFound,
  invalidAttendanceToken,
} from './attendance.messages.js';
import {
  attendanceCancelSchema,
  attendancePreviewSchema,
  attendanceTokenSchema,
  confirmOwnAttendanceSchema,
  ownAttendanceSchema,
} from './attendance.model.js';
import type { AttendanceService } from './attendance.service.js';

const path = '/api/attendance';

const linkLimits =
  'Limit: 30 requests per IP every 15 minutes on the preview and 10 every 15 minutes to confirm or cancel.';

const tokenErrors = {
  400: errorResponse(
    'Invalid data, or a token that does not match any attendance link (`INVALID_ATTENDANCE_TOKEN`).',
    { message: invalidAttendanceToken, code: 'INVALID_ATTENDANCE_TOKEN', fields: { token: invalidAttendanceToken } },
  ),
  409: conflictResponse(attendanceLinkExpired),
  503: serverBusyResponse,
};

const tokenRule =
  'The token comes from the reminder e-mail link (`/presenca#token=...`), created when the reminder is sent; only the hash is stored. It is valid while the booking is confirmed, at the reminder time, and until the start time. If the booking has passed, changed time or been cancelled, or if the link has already been used to cancel, the response is `ATTENDANCE_LINK_EXPIRED`, with no booking data.';

documentOperation({
  method: 'post',
  path: `${path}/preview`,
  operationId: 'previewAttendance',
  tag: tags.attendance.name,
  summary: 'View the booking summary through the attendance link',
  description: `Returns only what the attendance screen needs: type, time, doctor and specialty or exam, unit and address, whether attendance has already been confirmed and whether cancelling now would be late. It changes nothing; it uses POST so the token does not go into the URL or the logs. No login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceTokenSchema,
  success: { status: 200, description: 'Booking summary.', schema: attendancePreviewSchema },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: `${path}/confirm`,
  operationId: 'confirmAttendance',
  tag: tags.attendance.name,
  summary: 'Confirm attendance through the reminder link',
  description: `Marks that the patient will attend, records the \`attendance_confirmed\` event and returns the updated summary. Repeating is safe: the first confirmation counts and nothing changes. The link remains valid for cancelling afterwards. No login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceTokenSchema,
  success: { status: 200, description: 'Attendance confirmed.', schema: attendancePreviewSchema },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: `${path}/cancel`,
  operationId: 'cancelAttendance',
  tag: tags.attendance.name,
  summary: 'Cancel the booking through the reminder link',
  description: `Cancels the booking with the same rules and effects as the cancellation by the patient in the app: within the policy window it is flagged as late, the \`cancelled\` event is recorded, the slot becomes free again and, after the commit, the doctor receives \`appointment_cancelled_by_patient\`. The reason is optional. The link is valid only once for cancelling. No login. ${tokenRule} ${linkLimits}`,
  auth: publicSecurity,
  body: attendanceCancelSchema,
  success: { status: 204, description: 'Booking cancelled.' },
  errors: tokenErrors,
});

documentOperation({
  method: 'post',
  path: '/api/patient/bookings/{id}/attendance',
  operationId: 'confirmOwnAttendance',
  tag: tags.attendance.name,
  summary: 'Confirm attendance through the app',
  description:
    'The logged-in patient confirms they will attend one of their own appointments or exams that is confirmed and has not started yet, and the `attendance_confirmed` event is recorded. Send in `startsAt` the start that the screen was showing: if the booking changed, was cancelled or has already started, the response is `INVALID_STATE` and nothing changes. Repeating is safe and returns the first confirmation. For other users, it responds as nonexistent. Limit: 60 requests per minute per IP.',
  params: idParams,
  body: confirmOwnAttendanceSchema,
  success: { status: 200, description: 'Attendance confirmed.', schema: ownAttendanceSchema },
  errors: {
    403: forbiddenResponse,
    404: notFoundResponse(bookingNotFound),
    409: conflictResponse(attendanceNotConfirmable),
  },
});

interface AttendanceRouterDeps {
  service: AttendanceService;
  requireAuth: RequestHandler;
  requirePatient: RequestHandler;
}

export function createAttendanceRouter({ service, requireAuth, requirePatient }: AttendanceRouterDeps): Router {
  const previewLimit = limitRequests(30, 15 * MINUTE);
  const actionLimit = limitRequests(10, 15 * MINUTE);
  const writeLimit = limitRequests(60);
  const preview: RequestHandler = async (req, res) => {
    res.json(await service.preview(attendanceTokenSchema.parse(req.body)));
  };
  const confirm: RequestHandler = async (req, res) => {
    res.json(await service.confirm(attendanceTokenSchema.parse(req.body)));
  };
  const cancel: RequestHandler = async (req, res) => {
    await service.cancel(attendanceCancelSchema.parse(req.body));
    res.status(204).end();
  };
  const confirmOwn: RequestHandler = async (req, res) => {
    const { id } = idParams.parse(req.params);
    res.json(await service.confirmOwn(id, authOf(req).user.id, confirmOwnAttendanceSchema.parse(req.body)));
  };

  const router = Router();
  router.post(`${path}/preview`, previewLimit, noStore, preview);
  router.post(`${path}/confirm`, actionLimit, noStore, confirm);
  router.post(`${path}/cancel`, actionLimit, noStore, cancel);
  router.post('/api/patient/bookings/:id/attendance', writeLimit, ...guarded(requireAuth, requirePatient), confirmOwn);
  return router;
}
