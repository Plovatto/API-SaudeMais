import { Router, type RequestHandler } from 'express';
import {
  conflictResponse,
  errorResponse,
  exampleRestrictedResponse,
  forbiddenResponse,
  notFoundResponse,
  serverBusyResponse,
} from '../../docs/common-schemas.js';
import type { Message } from '../../lib/messages.js';
import { documentOperation, type OperationDoc } from '../../docs/operation.js';
import { tags } from '../../docs/tags.js';
import type { FieldConflict } from '../../lib/app-error.js';
import { idParams } from '../../lib/params.js';
import { noStore } from '../../middleware/auth.js';
import { limitRequests } from '../../middleware/rate-limit.js';
import { WELCOME_TOKEN_HOURS } from '../password-reset/password-reset.service.js';
import { emailConflicts } from '../users/user.messages.js';
import type { AdminUserController } from './admin-users.controller.js';
import {
  adminConflicts,
  doctorProfileNotFound,
  inDoctorProfile,
  unavailable,
  userNotFound,
} from './admin-users.messages.js';
import {
  adminUserDetailSchema,
  adminUserPageSchema,
  createUserSchema,
  deactivationImpactSchema,
  doctorProfileInputSchema,
  roleParams,
  updateDoctorProfileSchema,
  updateUserSchema,
  usersQuery,
} from './admin-users.model.js';

const userMissing = notFoundResponse(userNotFound);
const unavailableResponse = ({ code, field, message }: FieldConflict) =>
  errorResponse(
    'New specialty or unit that is inactive or does not exist (`SPECIALTY_UNAVAILABLE`, `UNIT_UNAVAILABLE`), specialties from different councils (`SPECIALTY_COUNCIL_MISMATCH`) or a new specialty in a list above the policy limit (`SPECIALTY_LIMIT`).',
    { message, code, fields: { [field]: message } },
  );

interface Operation extends Omit<OperationDoc, 'tag' | 'errors'> {
  notFound?: Message;
  conflict?: ReturnType<typeof conflictResponse>;
  unprocessable?: FieldConflict;
  busy?: boolean;
  restricted?: boolean;
}

function document({ notFound, conflict, unprocessable, busy, restricted, ...operation }: Operation) {
  documentOperation({
    ...operation,
    tag: tags.administration.name,
    errors: {
      403: restricted ? exampleRestrictedResponse : forbiddenResponse,
      ...(operation.params && { 404: notFound ? notFoundResponse(notFound) : userMissing }),
      ...(conflict && { 409: conflict }),
      ...(unprocessable && { 422: unavailableResponse(unprocessable) }),
      ...(busy && { 503: serverBusyResponse }),
    },
  });
}

const detail = { schema: adminUserDetailSchema };

document({
  method: 'get',
  path: '/api/admin/users',
  operationId: 'adminListUsers',
  summary: 'List users',
  description:
    'Paginated list in alphabetical order. `search` looks in the name (ignoring accents) and in the e-mail; `role` and `status` filter by role and by active or deactivated account. Never shows passwords, notes or results.',
  query: usersQuery,
  success: { status: 200, description: 'Page of users.', schema: adminUserPageSchema },
});
document({
  method: 'post',
  path: '/api/admin/users',
  operationId: 'adminCreateUser',
  summary: 'Register user',
  description: `Creates a patient, doctor or admin account. Every account is also a patient; for \`doctor\`, send \`doctorProfile\` (the council comes from the specialty). The account starts without a usable password: signing in before creating the password answers \`INVALID_CREDENTIALS\`. After saving, the person receives by e-mail a link valid for ${WELCOME_TOKEN_HOURS} hours to create the password at \`POST /api/password-reset/confirm\`; this link counts toward the per-account limits of \`POST /api/admin/users/{id}/password-reset\`. Sign-up requests not yet confirmed for the same e-mail stop being valid. It is recorded in the audit log (\`user.created\`) and, unlike self sign-up, does not raise the \`user_registered\` notice for the admins.`,
  body: createUserSchema,
  conflict: conflictResponse(emailConflicts.users_email_key, inDoctorProfile(adminConflicts.registryTaken)),
  unprocessable: inDoctorProfile(unavailable.specialty),
  busy: true,
  restricted: true,
  success: { status: 201, description: 'User registered.', ...detail },
});
document({
  method: 'get',
  path: '/api/admin/users/{id}',
  operationId: 'adminGetUser',
  summary: 'View a user',
  description: 'Account data, roles and, when there is one, the doctor profile.',
  params: idParams,
  success: { status: 200, description: 'User.', ...detail },
});
document({
  method: 'patch',
  path: '/api/admin/users/{id}',
  operationId: 'adminUpdateUser',
  summary: 'Update name, phone or CPF',
  description:
    'Updates only the fields sent. The e-mail does not change, and the admin never sees or sets passwords. `cpf` corrects the person CPF (or records the first one, for accounts created by the admin): it must be valid and not belong to another account (`CPF_TAKEN`); the audit log (`user.updated`) stores only the old and new values, masked, and sending the CPF already saved changes nothing. The example account cannot have its CPF corrected (`EXAMPLE_ACCOUNT_RESTRICTED`).',
  params: idParams,
  body: updateUserSchema,
  conflict: conflictResponse(adminConflicts.anonymized, adminConflicts.cpfTaken),
  restricted: true,
  success: { status: 200, description: 'User updated.', ...detail },
});
document({
  method: 'get',
  path: '/api/admin/users/{id}/deactivation-impact',
  operationId: 'adminDeactivationImpact',
  summary: 'View the impact of deactivating',
  description: 'How many future bookings would be cancelled if the account were deactivated.',
  params: idParams,
  success: { status: 200, description: 'Affected bookings.', schema: deactivationImpactSchema },
});
document({
  method: 'post',
  path: '/api/admin/users/{id}/deactivate',
  operationId: 'adminDeactivateUser',
  summary: 'Deactivate account',
  description:
    'Blocks sign-in and ends all sessions; cancels the person active future bookings, as patient and as doctor, and notifies the other party (`appointment_cancelled`). It is not possible to deactivate your own account or the last admin. Repeating has no effect.',
  params: idParams,
  conflict: conflictResponse(adminConflicts.selfOrLastAdmin, adminConflicts.anonymized),
  restricted: true,
  success: { status: 200, description: 'Account deactivated.', ...detail },
});
document({
  method: 'post',
  path: '/api/admin/users/{id}/reactivate',
  operationId: 'adminReactivateUser',
  summary: 'Reactivate account',
  description: 'Allows sign-in again. Repeating has no effect. An account the person deleted themselves does not come back.',
  params: idParams,
  conflict: conflictResponse(adminConflicts.anonymized),
  restricted: true,
  success: { status: 200, description: 'Account reactivated.', ...detail },
});
document({
  method: 'post',
  path: '/api/admin/users/{id}/password-reset',
  operationId: 'adminSendPasswordReset',
  summary: 'Send password reset link',
  description:
    'Sends to the account e-mail a link for the person to create the password themselves, with the same limits as a request made by them.',
  params: idParams,
  conflict: conflictResponse(adminConflicts.resetNotSent, adminConflicts.inactive, adminConflicts.anonymized),
  success: { status: 202, description: 'Link sent.' },
});
document({
  method: 'post',
  path: '/api/admin/users/{id}/roles/{role}',
  operationId: 'adminGrantRole',
  summary: 'Make admin',
  description: 'Grants the admin role. For doctors, use the doctor profile. Repeating has no effect.',
  params: roleParams,
  conflict: conflictResponse(adminConflicts.inactive, adminConflicts.anonymized),
  restricted: true,
  success: { status: 200, description: 'Role granted.', ...detail },
});
document({
  method: 'delete',
  path: '/api/admin/users/{id}/roles/{role}',
  operationId: 'adminRevokeRole',
  summary: 'Remove the admin role',
  description: 'It is not possible to remove the role from your own account or from the last active admin.',
  params: roleParams,
  conflict: conflictResponse(adminConflicts.selfOrLastAdmin, adminConflicts.anonymized),
  restricted: true,
  success: { status: 200, description: 'Role removed.', ...detail },
});
document({
  method: 'post',
  path: '/api/admin/users/{id}/doctor-profile',
  operationId: 'adminCreateDoctorProfile',
  summary: 'Make doctor',
  description:
    'Creates the doctor profile with the specialties (in order, the first is the main one, each with an optional RQE), unit and professional registration, and grants the doctor role. The council comes from the specialties, which must all belong to the same council, and the list cannot exceed the policy `maxDoctorSpecialties`.',
  params: idParams,
  body: doctorProfileInputSchema,
  conflict: conflictResponse(
    adminConflicts.registryTaken,
    adminConflicts.profileExists,
    adminConflicts.inactive,
    adminConflicts.anonymized,
  ),
  unprocessable: unavailable.specialty,
  restricted: true,
  success: { status: 201, description: 'Doctor profile created.', ...detail },
});
document({
  method: 'patch',
  path: '/api/admin/users/{id}/doctor-profile',
  operationId: 'adminUpdateDoctorProfile',
  summary: 'Update doctor profile',
  description:
    'Updates only the fields sent. `specialties` replaces the whole list, in the order sent (the first becomes the main one); specialties the doctor already has remain valid even if deactivated in the catalog, and new ones must be active. Adding a specialty is refused when the list ends up above `maxDoctorSpecialties` (a doctor already above the limit can reorder or remove, but not gain new ones). Removing a specialty that has future appointments of theirs is refused (`SPECIALTY_HAS_FUTURE_APPOINTMENTS`), and changing the unit is refused while there are future appointments.',
  params: idParams,
  body: updateDoctorProfileSchema,
  notFound: doctorProfileNotFound,
  conflict: conflictResponse(
    adminConflicts.registryTaken,
    adminConflicts.futureAppointments,
    adminConflicts.specialtyInUse,
    adminConflicts.anonymized,
  ),
  unprocessable: unavailable.specialty,
  restricted: true,
  success: { status: 200, description: 'Doctor profile updated.', ...detail },
});
document({
  method: 'delete',
  path: '/api/admin/users/{id}/doctor-profile',
  operationId: 'adminDeleteDoctorProfile',
  summary: 'Remove doctor profile',
  description:
    'Removes the doctor role from the account; the registration data is kept for the history and can become valid again with a new POST. The active future appointments they attend are cancelled and the patients receive the `appointment_cancelled` notice.',
  params: idParams,
  notFound: doctorProfileNotFound,
  conflict: conflictResponse(adminConflicts.anonymized),
  restricted: true,
  success: { status: 200, description: 'Doctor profile removed.', ...detail },
});

interface AdminUserRouterDeps {
  controller: AdminUserController;
  requireAuth: RequestHandler;
  requireAdmin: RequestHandler;
}

export function createAdminUserRouter({ controller, requireAuth, requireAdmin }: AdminUserRouterDeps): Router {
  const adminLimit = limitRequests(120);
  const adminOnly = [noStore, requireAuth, requireAdmin];

  const router = Router();
  router.get('/api/admin/users', adminLimit, ...adminOnly, controller.page);
  router.post('/api/admin/users', adminLimit, ...adminOnly, controller.create);
  router.get('/api/admin/users/:id', adminLimit, ...adminOnly, controller.detail);
  router.patch('/api/admin/users/:id', adminLimit, ...adminOnly, controller.update);
  router.get('/api/admin/users/:id/deactivation-impact', adminLimit, ...adminOnly, controller.impact);
  router.post('/api/admin/users/:id/deactivate', adminLimit, ...adminOnly, controller.deactivate);
  router.post('/api/admin/users/:id/reactivate', adminLimit, ...adminOnly, controller.reactivate);
  router.post('/api/admin/users/:id/password-reset', adminLimit, ...adminOnly, controller.passwordReset);
  router.post('/api/admin/users/:id/roles/:role', adminLimit, ...adminOnly, controller.grantRole);
  router.delete('/api/admin/users/:id/roles/:role', adminLimit, ...adminOnly, controller.revokeRole);
  router.post('/api/admin/users/:id/doctor-profile', adminLimit, ...adminOnly, controller.createDoctorProfile);
  router.patch('/api/admin/users/:id/doctor-profile', adminLimit, ...adminOnly, controller.updateDoctorProfile);
  router.delete('/api/admin/users/:id/doctor-profile', adminLimit, ...adminOnly, controller.deleteDoctorProfile);
  return router;
}
