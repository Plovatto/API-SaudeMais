import type { Env } from '../config/env.js';
import { logger } from '../config/logger.js';
import type { Database } from '../database/pg-client.js';
import { createMaintenance } from '../jobs/maintenance.js';
import { systemClock, type Clock } from '../lib/clock.js';
import { createS3ObjectStorage, type ObjectStorage } from '../lib/object-storage.js';
import type { MailQueue } from '../mail/index.js';
import { createTranslationService, noneTranslator, TranslationService } from '../translation/index.js';
import { createAdminAuditModule } from './admin-audit/index.js';
import { createAdminHomeModule } from './admin-home/index.js';
import { createAdminReportsModule } from './admin-reports/index.js';
import { createAdminUsersModule } from './admin-users/index.js';
import { createAnnouncementsModule } from './announcements/index.js';
import { createAppointmentsModule } from './appointments/index.js';
import { createAttendanceModule } from './attendance/index.js';
import { bookingsDataExport, healthMetricsDataExport } from './bookings/bookings.data-export.js';
import { createBookingsModule } from './bookings/index.js';
import { createCatalogModule } from './catalog/index.js';
import { clinicalDocumentsDataExport } from './clinical-documents/clinical-documents.data-export.js';
import { createClinicalDocumentsModule } from './clinical-documents/index.js';
import { createContentTranslationsModule } from './content-translations/index.js';
import { createDoctorAgendaModule } from './doctor-agenda/index.js';
import { createDoctorInsightsModule } from './doctor-insights/index.js';
import { createDoctorScheduleModule } from './doctor-schedule/index.js';
import { createDoctorsModule } from './doctors/index.js';
import { emailPreferencesDataExport } from './email-notifications/email-notifications.data-export.js';
import { createEmailNotificationsModule } from './email-notifications/index.js';
import { createExamBookingsModule } from './exam-bookings/index.js';
import { examResultsDataExport } from './exam-results/exam-results.data-export.js';
import { createExamResultsModule } from './exam-results/index.js';
import { createLabIntegrationModule } from './lab-integration/index.js';
import { createDocumentSigningModule } from './document-signing/index.js';
import { SignatureVerifier } from './document-signing/document-signing.verifier.js';
import { notificationsDataExport } from './notifications/notifications.data-export.js';
import { createNotificationsModule } from './notifications/index.js';
import { createPasswordResetModule } from './password-reset/index.js';
import { createPatientBookingsModule } from './patient-bookings/index.js';
import { createPatientChartModule } from './patient-chart/index.js';
import { createPrivacyModule } from './privacy/index.js';
import { createPushModule, type PushClient, type PushConfig } from './push/index.js';
import { pushSubscriptionsDataExport } from './push/push.data-export.js';
import { createSeedModule } from './seed/index.js';
import { createSignUpModule } from './sign-up/index.js';
import { createTranslationGlossaryModule } from './translation-glossary/index.js';
import { accountDataExport, sessionsDataExport } from './users/user.data-export.js';
import { createUnitClosuresModule } from './unit-closures/index.js';
import { createUsersModule, type SessionPolicy } from './users/index.js';
import { createVisitRecordsModule } from './visit-records/index.js';
import { SessionCache } from './users/user.session-cache.js';
import { createVisitRatingsModule } from './visit-ratings/index.js';
import { visitRatingsDataExport } from './visit-ratings/visit-ratings.data-export.js';
import { createClinicalListsModule } from './clinical-lists/index.js';
import { clinicalListsDataExport } from './clinical-lists/clinical-lists.data-export.js';
import { createIcdCodesModule } from './icd-codes/index.js';
import { createAssistantModule, type AssistantConfig } from './assistant/index.js';
import { assistantDataExport } from './assistant/assistant.data-export.js';
import { createGeminiRouter } from '../lib/ai/gemini.js';

export interface ModulesDeps {
  db: Database;
  clock: Clock;
  policy: SessionPolicy;
  mail: MailQueue;
  appUrl: string;
  resetExample?: boolean;
  translation?: TranslationService;
  signatureCaKeys?: readonly string[];
  assistant?: AssistantConfig;
  storage?: ObjectStorage | undefined;
  push?: PushConfig | undefined;
  pushClient?: PushClient | undefined;
}

export function createModules(deps: ModulesDeps) {
  const sessions = new SessionCache(deps.clock);
  const translation = deps.translation ?? new TranslationService(noneTranslator);
  const email = createEmailNotificationsModule(deps);
  const push = createPushModule({ db: deps.db, clock: deps.clock, config: deps.push, client: deps.pushClient });
  const notifications = createNotificationsModule({
    ...deps,
    onDelivered: (deliveries) => {
      push.notifier.deliver(deliveries);
      email.notifier.deliver(deliveries);
    },
  });
  const users = createUsersModule({ ...deps, sessions });
  const passwordReset = createPasswordResetModule({ ...deps, sessions });
  const signUp = createSignUpModule({
    ...deps,
    users: users.service,
    notifications: notifications.service,
  });
  const glossary = createTranslationGlossaryModule({ db: deps.db, clock: deps.clock });
  const contentTranslations = createContentTranslationsModule({
    db: deps.db,
    clock: deps.clock,
    translation,
    glossary: glossary.store,
    requireAuth: users.requireAuth,
  });
  const { freeText, prefill } = contentTranslations;
  const bookings = createBookingsModule({ db: deps.db, clock: deps.clock, notifications: notifications.service });
  const catalog = createCatalogModule({ db: deps.db, clock: deps.clock, requireAuth: users.requireAuth, prefill });
  const adminUsers = createAdminUsersModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    passwordReset: passwordReset.service,
    sessions,
    bookings: bookings.service,
    users: users.service,
  });
  const doctorSchedule = createDoctorScheduleModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
  });
  const labIntegration = createLabIntegrationModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    storage: deps.storage,
  });
  const doctors = createDoctorsModule({ db: deps.db, clock: deps.clock, requireAuth: users.requireAuth });
  const clinicalLists = createClinicalListsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
  });
  const visitRecords = createVisitRecordsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    freeText,
    problems: clinicalLists.service,
  });
  const appointments = createAppointmentsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    bookings: bookings.service,
    freeText,
    visitRecords: visitRecords.service,
  });
  const examBookings = createExamBookingsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    bookings: bookings.service,
    freeText,
    visitRecords: visitRecords.service,
  });
  const patientBookings = createPatientBookingsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    freeText,
  });
  const doctorAgenda = createDoctorAgendaModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    freeText,
  });
  const examResults = createExamResultsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
    storage: deps.storage,
  });
  const patientChart = createPatientChartModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
  });
  const doctorInsights = createDoctorInsightsModule({ db: deps.db, clock: deps.clock, requireAuth: users.requireAuth });
  const attendance = createAttendanceModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    bookings: bookings.service,
  });
  const signatureVerifier = new SignatureVerifier(deps.signatureCaKeys ?? []);
  const clinicalDocuments = createClinicalDocumentsModule({
    db: deps.db,
    clock: deps.clock,
    appUrl: deps.appUrl,
    requireAuth: users.requireAuth,
    notifications: notifications.service,
    verifier: signatureVerifier,
    medications: clinicalLists.service,
    freeText,
  });
  const documentSigning = createDocumentSigningModule({
    db: deps.db,
    clock: deps.clock,
    verifier: signatureVerifier,
    notifications: notifications.service,
    integrations: labIntegration.service,
    medications: clinicalLists.service,
  });
  const adminHome = createAdminHomeModule({ db: deps.db, clock: deps.clock, requireAuth: users.requireAuth });
  const announcements = createAnnouncementsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
    prefill,
  });
  const unitClosures = createUnitClosuresModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    bookings: bookings.service,
    freeText,
  });
  const adminAudit = createAdminAuditModule({ db: deps.db, requireAuth: users.requireAuth, freeText });
  const adminReports = createAdminReportsModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    freeText,
  });
  const visitRatings = createVisitRatingsModule({ db: deps.db, clock: deps.clock, requireAuth: users.requireAuth });
  const privacy = createPrivacyModule({
    db: deps.db,
    clock: deps.clock,
    mail: deps.mail,
    appUrl: deps.appUrl,
    requireAuth: users.requireAuth,
    users: users.service,
    bookings: bookings.service,
    sessions,
    sections: [
      accountDataExport,
      sessionsDataExport,
      emailPreferencesDataExport,
      pushSubscriptionsDataExport,
      bookingsDataExport,
      healthMetricsDataExport,
      examResultsDataExport,
      notificationsDataExport,
      visitRatingsDataExport,
      clinicalDocumentsDataExport,
      clinicalListsDataExport,
      assistantDataExport,
    ],
  });
  const icdCodes = createIcdCodesModule({ db: deps.db, requireAuth: users.requireAuth, freeText });
  const seed = createSeedModule({
    db: deps.db,
    users: users.service,
    schedules: doctorSchedule.service,
    clock: deps.clock,
    lab: labIntegration.service,
    sessions,
    appointments: appointments.service,
    clinicalLists: clinicalLists.service,
    documents: clinicalDocuments.service,
    signing: documentSigning.service,
    visitRecords: visitRecords.service,
  });
  const assistant = createAssistantModule({
    db: deps.db,
    clock: deps.clock,
    requireAuth: users.requireAuth,
    reports: adminReports.service,
    freeText,
    ...(deps.assistant && { config: deps.assistant }),
    help: {
      notifications: notifications.service,
      patientBookings: patientBookings.service,
      catalog: catalog.service,
      doctors: doctors.service,
      appointments: appointments.service,
      examBookings: examBookings.service,
      attendance: attendance.service,
      examResults: examResults.service,
      clinicalDocuments: clinicalDocuments.service,
      doctorAgenda: doctorAgenda.service,
      doctorSchedule: doctorSchedule.service,
      adminUsers: adminUsers.service,
    },
  });
  const maintenance = createMaintenance({
    db: deps.db,
    clock: deps.clock,
    bookings: bookings.service,
    notifications: notifications.service,
    reminders: email.notifier,
    ...(deps.resetExample && {
      resetExample: async () => {
        const warnings: string[] = [];
        const restored = await seed.service.restoreExample(warnings);
        for (const warning of warnings) logger.warn(warning);
        return restored;
      },
    }),
  });
  return {
    users,
    passwordReset,
    signUp,
    catalog,
    adminUsers,
    seed,
    adminHome,
    adminAudit,
    announcements,
    doctorSchedule,
    doctors,
    appointments,
    notifications,
    email,
    push,
    maintenance,
    translation,
    glossary,
    freeText,
    prefill,
    privacy,
    unitClosures,
    clinicalLists,
    clinicalDocuments,
    assistant,
    routers: [
      users.router,
      signUp.router,
      passwordReset.router,
      catalog.router,
      adminUsers.router,
      adminHome.router,
      adminReports.router,
      adminAudit.router,
      announcements.router,
      contentTranslations.router,
      doctorSchedule.router,
      doctors.router,
      appointments.router,
      examBookings.router,
      patientBookings.router,
      doctorAgenda.router,
      labIntegration.router,
      examResults.router,
      patientChart.router,
      doctorInsights.router,
      clinicalDocuments.router,
      notifications.routerFor(users.requireAuth),
      email.routerFor(users.requireAuth),
      push.routerFor(users.requireAuth),
      privacy.router,
      attendance.router,
      unitClosures.router,
      visitRatings.router,
      visitRecords.router,
      icdCodes.router,
      clinicalLists.router,
      documentSigning.router,
      assistant.router,
    ],
  };
}

export function objectStorageOf(
  config: Pick<
    Env,
    | 'OBJECT_STORAGE_ENDPOINT'
    | 'OBJECT_STORAGE_REGION'
    | 'OBJECT_STORAGE_BUCKET'
    | 'OBJECT_STORAGE_ACCESS_KEY_ID'
    | 'OBJECT_STORAGE_SECRET_ACCESS_KEY'
  >,
): ObjectStorage | undefined {
  const { OBJECT_STORAGE_BUCKET: bucket, OBJECT_STORAGE_ACCESS_KEY_ID: accessKeyId } = config;
  const secretAccessKey = config.OBJECT_STORAGE_SECRET_ACCESS_KEY;
  if (!bucket || !accessKeyId || !secretAccessKey) return undefined;
  return createS3ObjectStorage({
    endpoint: config.OBJECT_STORAGE_ENDPOINT,
    region: config.OBJECT_STORAGE_REGION,
    bucket,
    accessKeyId,
    secretAccessKey,
  });
}

export function pushConfigOf(
  config: Pick<Env, 'VAPID_PUBLIC_KEY' | 'VAPID_PRIVATE_KEY' | 'VAPID_SUBJECT'>,
): PushConfig | undefined {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = config;
  if (!publicKey || !privateKey || !subject) return undefined;
  return { publicKey, privateKey, subject };
}

export function createModulesFromEnv(
  config: Pick<
    Env,
    | 'APP_PUBLIC_URL'
    | 'SESSION_TTL_HOURS'
    | 'SESSION_REMEMBER_DAYS'
    | 'EXAMPLE_ACCOUNT_RESET'
    | 'TRANSLATION_PROVIDER'
    | 'TRANSLATION_MODELS_DIR'
    | 'TRANSLATION_IDLE_UNLOAD_MINUTES'
    | 'SIGNATURE_CA_PUBLIC_KEYS'
    | 'ASSISTANT_ENABLED'
    | 'GEMINI_API_KEY'
    | 'OBJECT_STORAGE_ENDPOINT'
    | 'OBJECT_STORAGE_REGION'
    | 'OBJECT_STORAGE_BUCKET'
    | 'OBJECT_STORAGE_ACCESS_KEY_ID'
    | 'OBJECT_STORAGE_SECRET_ACCESS_KEY'
    | 'VAPID_PUBLIC_KEY'
    | 'VAPID_PRIVATE_KEY'
    | 'VAPID_SUBJECT'
  >,
  db: Database,
  mail: MailQueue,
) {
  if (config.SIGNATURE_CA_PUBLIC_KEYS.length === 0) {
    logger.warn('SIGNATURE_CA_PUBLIC_KEYS is not set: digital signatures stay pending and cannot be verified');
  }
  return createModules({
    db,
    mail,
    clock: systemClock,
    appUrl: config.APP_PUBLIC_URL,
    resetExample: config.EXAMPLE_ACCOUNT_RESET,
    signatureCaKeys: config.SIGNATURE_CA_PUBLIC_KEYS,
    storage: objectStorageOf(config),
    push: pushConfigOf(config),
    translation: createTranslationService(config, logger),
    policy: { idleHours: config.SESSION_TTL_HOURS, maxDays: config.SESSION_REMEMBER_DAYS, maxSessionsPerUser: 10 },
    assistant: {
      enabled: config.ASSISTANT_ENABLED,
      ...(config.ASSISTANT_ENABLED && config.GEMINI_API_KEY && { provider: createGeminiRouter(config.GEMINI_API_KEY) }),
    },
  });
}
