export const apiDescription = `
**Saúde+** API, an appointment and exam scheduling system with three roles: patient, doctor and administrator.

The business routes live under \`/api\`. This version covers sign-up, login, logout, password reset, the account's own profile, the catalog and its administration, user administration, the doctor's weekly schedule, the list of doctors with each one's free slots, appointment requests with their detail, confirmation, cancellation, completion and no-show registration, the patient home and bookings, the doctor home and agenda, notifications and the laboratory integration, besides \`/health\` and this documentation. Each route lists what it can actually return.

## Language

The API speaks Portuguese (\`pt\`) and English (\`en\`). The language of each request comes from the \`Accept-Language\` header: the first supported language in order of preference wins and, with none, Portuguese is used. Success and error messages, including validation ones, come out in that language, and every response carries \`Content-Language\` with the language used and \`Vary: Accept-Language\`. Sign-up stores the request language for the account it creates, and each person can choose theirs in \`PATCH /api/me\` (\`locale\` field); that is the language of e-mails and of tasks done outside a request. With no stored choice, an e-mail the person asked for themselves (sign-up confirmation, password reset) comes out in the request language, and the ones sent to other people (notices, reminders, an account created by the administration) come out in Portuguese.

Generated files (PDF and spreadsheet) follow the request language, with dates and numbers in that language's format.

## Errors

Every error response has the same shape:

\`\`\`json
{
  "message": "Invalid data.",
  "code": "VALIDATION_ERROR",
  "fields": { "email": "Invalid e-mail." }
}
\`\`\`

- \`message\` is text in the request language (\`Accept-Language\`), ready to display.
- \`code\` is stable and lets the client decide what to do or choose its own text.
- \`fields\` appears on validation errors and on rule errors tied to a field, with one message per field, also in the request language.

| Status | When it happens |
|---|---|
| \`400\` | Invalid body, parameters or JSON |
| \`401\` | No session, expired session, wrong credentials or invalid API key |
| \`403\` | Deactivated account or missing the required role |
| \`404\` | Route, method or record does not exist |
| \`409\` | Conflict with the current state, such as an e-mail already registered |
| \`422\` | Business rule not met, such as a wrong current password |
| \`413\` | Body larger than 100 KB |
| \`415\` | Unsupported body charset or encoding |
| \`429\` | Attempt limit reached; the \`RateLimit\` header says when to try again |
| \`500\` | Internal error; the details stay in the logs only |
| \`503\` | Server busy checking passwords; try again shortly |

Someone else's booking answers \`404\`, as if it did not exist, and a time that is already taken answers \`409\`.

## Error codes

Codes shared by every route. Each route also lists its own specific codes.

| Code | Status | Meaning |
|---|---|---|
| \`VALIDATION_ERROR\` | 400 | A field failed validation; see \`fields\` |
| \`INVALID_JSON\` | 400 | The body is not valid JSON or is not an object or array |
| \`BAD_REQUEST\` | 400 or 415 | Malformed request, such as an invalid URL parameter or an unsupported charset or encoding |
| \`UNAUTHENTICATED\` | 401 | The route requires login and the token is missing, invalid or expired |
| \`FORBIDDEN\` | 403 | The account does not have the role the route requires |
| \`EXAMPLE_ACCOUNT_RESTRICTED\` | 403 | The example account attempted a change the daily restore does not undo; see Example accounts |
| \`INVALID_API_KEY\` | 401 | Laboratory route without the \`X-Api-Key\` key or with an invalid or revoked key |
| \`INVALID_RESET_TOKEN\` | 400 | Password reset link that is invalid, used or expired |
| \`INVALID_VERIFICATION_TOKEN\` | 400 | E-mail confirmation link that is invalid, used or expired |
| \`INVALID_CURRENT_PASSWORD\` | 422 | The current password given when changing the password is wrong |
| \`NOT_FOUND\` | 404 | The requested record does not exist |
| \`EMAIL_TAKEN\` | 409 | The e-mail already belongs to another account, case-insensitively |
| \`NAME_TAKEN\` | 409 | A catalog entry with that name already exists, case-insensitively |
| \`CODE_TAKEN\` | 409 | An exam type with that code already exists |
| \`EXAM_TYPE_INACTIVE\` | 409 | The exam type is inactive and cannot have an active offer |
| \`IN_USE\` | 409 | An active future booking is linked to the catalog entry; it cannot be deactivated, and an offer cannot have its capacity reduced below an occupied place |
| \`COUNCIL_IN_USE\` | 409 | The specialty has doctors; the council cannot change |
| \`SELF_OR_LAST_ADMIN\` | 409 | An administrator cannot deactivate or demote themselves nor leave the system without administrators |
| \`USER_INACTIVE\` | 403 or 409 | Deactivated account: login refused (403) or an action that requires an active account (409) |
| \`REGISTRY_TAKEN\` | 409 | The professional registry already belongs to another doctor |
| \`DOCTOR_PROFILE_EXISTS\` | 409 | The account already has a doctor profile |
| \`HAS_FUTURE_APPOINTMENTS\` | 409 | The doctor has future appointments that block the change |
| \`RESET_NOT_SENT\` | 409 | A reset link was sent recently or the link limit was reached |
| \`TIME_OFF_EXISTS\` | 409 | The doctor already blocked that day |
| \`SLOT_TAKEN\` | 409 | The chosen time was just taken in the doctor's agenda |
| \`NO_CAPACITY\` | 409 | There are no places left in the chosen exam slot |
| \`PATIENT_CONFLICT\` | 409 | The patient already has an active booking that overlaps the time |
| \`RESCHEDULE_WINDOW_CLOSED\` | 409 | The confirmed booking is inside the policy window and can only be cancelled, not rescheduled |
| \`RESCHEDULE_LIMIT\` | 409 | The booking has already been rescheduled the maximum number of times allowed by the policy |
| \`INVALID_STATE\` | 409 | The booking changed, was already confirmed, already started or was already closed since it was displayed; refresh and try again |
| \`NOT_STARTED\` | 409 | The confirmed appointment has not started yet; completion and no-show only apply from the start time |
| \`RESULT_FINAL\` | 409 | The exam already has a result with different content; the correction must come with \`status\` \`amended\` |
| \`RESULT_NOT_PUBLISHED\` | 409 | The exam has no result yet; the first publication must come with \`status\` \`final\` |
| \`RESULT_EXISTS\` | 409 | The exam already has a result with a different \`externalId\` |
| \`EXTERNAL_ID_TAKEN\` | 409 | The \`externalId\` was already used in another exam's result |
| \`SPECIALTY_UNAVAILABLE\`, \`UNIT_UNAVAILABLE\` | 422 | The chosen specialty or unit is inactive or does not exist |
| \`OVERLAP\` | 422 | Time ranges on the same day overlap; see \`fields\` |
| \`OUTSIDE_UNIT_HOURS\` | 422 | The time range falls outside the unit's opening hours; see \`fields\` |
| \`OUTSIDE_AVAILABILITY\` | 422 | The time is not a slot generated by the doctor's schedule, falls on a day the doctor blocked or, for an exam, is not a slot of the unit's hours |
| \`PAST_DATE\` | 422 | The day chosen to block or unblock has already passed |
| \`DATE_TOO_FAR\` | 422 | The day chosen to block is more than 365 days away |
| \`SAME_SLOT\` | 422 | The new time requested in a reschedule is the current time |
| \`ACTIVE_LIMIT\` | 422 | The patient reached a policy limit of active future bookings (\`maxActiveBookings\`, \`maxActiveAppointments\` or \`maxActiveExams\`) |
| \`CATALOG_LIMIT_REACHED\` | 422 | Specialties, units and exam types accept 200 active items each; creating or reactivating beyond that is refused |
| \`SPECIALTY_MISMATCH\` | 422 | The chosen doctor does not practice the chosen specialty |
| \`SELF_BOOKING\` | 422 | The doctor tried to book an appointment with themselves |
| \`REASON_REQUIRED\` | 422 | The doctor must give a reason when cancelling an appointment |
| \`NOT_ELIGIBLE\` | 422 | The exam was cancelled or has not started yet, so it does not receive a result |
| \`ISSUED_IN_FUTURE\` | 422 | The result's issue date is more than 5 minutes ahead of the API clock |
| \`WRONG_RESULT_FORMAT\` | 422 | A laboratory exam takes \`items\`; an imaging exam takes \`report\` |
| \`INVALID_CERTIFICATE\` | 422 | The signature certificate was not issued by the pinned CA, is malformed or is valid for more than 1 day |
| \`SIGNER_MISMATCH\` | 422 | The certificate holder is not the doctor who issued the document |
| \`SIGNED_AT_OUT_OF_RANGE\` | 422 | The signing time is outside the certificate's validity, before the request or in the future |
| \`INVALID_SIGNATURE\` | 422 | The signature does not match the document digest |
| \`ALREADY_SIGNED\` | 409 | The document was already signed with a different signature |
| \`CERTIFICATE_REUSED\` | 409 | The certificate was already used in another signature |
| \`DOCUMENT_REVOKED\` | 409 | The document was revoked and can no longer be signed |
| \`DOCUMENT_ALTERED\` | 409 | The document content does not match the digest requested for signing |
| \`SIGNATURE_PENDING\` | 409 | A special-control prescription can only be downloaded by the patient after it is signed |
| \`SIGNING_NOT_CONFIGURED\` | 503 | The API has no public key of the signing CA configured |
| \`ROUTE_NOT_FOUND\` | 404 | The route or method does not exist |
| \`PAYLOAD_TOO_LARGE\` | 413 | The body exceeded 100 KB |
| \`TOO_MANY_REQUESTS\` | 429 | Too many requests from the same IP (300 per minute) or the route's own limit |
| \`INTERNAL_ERROR\` | 500 | Unexpected server error |
| \`SERVER_BUSY\` | 503 | Too many passwords being checked at the same time |

## Authentication

Request the account at \`POST /api/users/register\`; it is created when the person confirms the link received by e-mail at \`POST /api/users/verify-email\`, which already returns the session token, with no separate login. After that, sign in at \`POST /api/users/login\` to receive a new token. Routes that require login show a padlock and take the token in the header:

\`\`\`http
Authorization: Bearer <token>
\`\`\`

Without "Remember me", the session expires after 12 hours without use; with it, it lasts 7 days. No session lasts more than 7 days, and \`POST /api/users/logout\` ends the session immediately. When the session is no longer valid, the route answers \`401\` with \`UNAUTHENTICATED\`.

The **Authorize** button on this page sends the token on every test call. Outside production, the token stays saved in this browser until you click **Logout**.

## Laboratory integration

The partner laboratory uses an API key created by the administrator at \`POST /api/admin/integration-clients\`. The key is shown only once, the API stores only its hash, and the administrator can revoke it at any time. The laboratory routes take the key in the header, with no session:

\`\`\`http
X-Api-Key: slab_<prefix>_<secret>
\`\`\`

\`GET /api/integrations/lab/worklist\` lists, by public code only, the day's exams awaiting a result, and \`POST /api/integrations/lab/results\` publishes the result of one of them. Resending the same content changes nothing, and a correction (\`amended\`) creates a new version. Each key has its own limit of 60 requests per minute.

## Digital signature

Prescriptions and certificates are born with a signing request. A cloud provider, simulated in demonstration by the Saúde+ Demonstration CA (\`npm run sign:simulate\`), uses a \`signature\`-scope key (\`ssig_<prefix>_<secret>\`) to read the queue at \`GET /api/integrations/signature/requests\` and to send each Ed25519 signature with its certificate at \`POST /api/integrations/signature/signatures\`. The API only accepts certificates signed by one of the public keys in \`SIGNATURE_CA_PUBLIC_KEYS\`; the CA's private key stays with the provider only. Public verification recomputes the document's SHA-256 digest and checks the signature on every lookup, so any change to the content shows up as an invalid signature.

## Example accounts

The seed (\`npm run db:seed\`) creates the patient and doctor example accounts once, when they do not exist yet. The account with all three roles is only created when \`EXAMPLE_ACCOUNT_RESET=true\`:

- Patient: \`paciente@saudemais.test\`, password \`paciente-demo-123\`.
- Doctor, who is also a patient and goes through the role choice: \`medico@saudemais.test\`, password \`medico-demo-123\`.
- Patient, doctor and administrator in the same account, to try the three roles: \`admin@saudemais.com\`, password \`completo-demo-123\`.

The patient and doctor accounts follow the same rules and limits as any account, are never restored, and the administrator can edit, promote or deactivate them; like the account with the three roles, they cannot change their own name, phone, CPF, date of birth, sex or password, end their sessions or delete the account (\`EXAMPLE_ACCOUNT_RESTRICTED\`), because the credentials are public. The account with the three roles accepts any change, except granting or removing the doctor and administrator roles, registering users, reactivating doctors or administrators, changing doctor profiles, deactivating doctors or administrators, lowering the audit or notification retention days, renaming or deactivating the unit and specialty of its own doctor profile, creating or revoking laboratory integrations, and creating or deleting unit closures (\`EXAMPLE_ACCOUNT_RESTRICTED\`), because the restore would not undo those. It goes back to the original once a day when \`EXAMPLE_ACCOUNT_RESET=true\` and never receives e-mails.

## Automatic jobs

A maintenance job records what time has already decided. It takes advantage of moments when the database is already active, at most once an hour, and runs at least once a day; so a change below can take up to a day to appear:

- An appointment request \`pending\` whose time has arrived becomes \`expired\`, and the patient receives the \`appointment_expired\` notification. Before that, the lists already show it as \`expired\`.
- An exam \`confirmed\` whose time has ended becomes \`completed\`.
- An appointment \`confirmed\` that started 72 hours ago with no doctor record becomes \`completed\`, with the system as the author in the history.
- Expired sessions are deleted, as are password reset links expired for more than 48 hours, notifications older than 90 days and audit records older than 180 days.

## Dates

- Date and time, such as the start of a slot, in ISO 8601 and UTC: \`2026-11-20T13:30:00.000Z\`.
- Dates without a time, such as the slots' \`from\` and \`to\`, as \`YYYY-MM-DD\`, in the São Paulo time zone (\`America/Sao_Paulo\`).
- To book, send back the \`startsAt\` received in the slot list, without building the time on the client.

## Pagination

Paginated lists take \`page\` (from 1) and \`pageSize\` (up to 50) and answer:

\`\`\`json
{ "items": [], "page": 1, "pageSize": 20, "total": 0 }
\`\`\`
`.trim();
