export const tags = {
  system: {
    name: 'System',
    description: 'Server status. Requires no login and does not query the database.',
  },
  accounts: {
    name: 'Accounts',
    description: 'Sign-up, login and logout. The session is an opaque token sent in `Authorization: Bearer <token>`.',
  },
  profile: { name: 'Profile', description: 'Data, password and sessions of the signed-in account. Requires login.' },
  catalog: {
    name: 'Catalog',
    description: 'Active specialties, units and exam types, used in bookings. Requires login.',
  },
  scheduling: {
    name: 'Scheduling',
    description:
      'Doctors, free slots, appointment requests, exam booking and cancellation. Requires the patient role; the detail and cancellation of an appointment are also open to the doctor who attends it.',
  },
  patient: {
    name: 'Patient',
    description: 'Home, bookings and exam results of the signed-in patient. Requires the patient role.',
  },
  doctor: {
    name: 'Doctor',
    description:
      'Agenda and routine of the signed-in doctor and exam results of patients under exam review. Requires the doctor role.',
  },
  notifications: {
    name: 'Notifications',
    description:
      'Notices of the signed-in account, separated by the role of the open area (`role`). The client builds the text from `type` and `params`. Also holds the web push subscriptions of the browser (`/api/notifications/push`). Requires login.',
  },
  administration: {
    name: 'Administration',
    description:
      'Users, roles and doctor profiles; catalog of specialties, units, hours, exams, offers and the booking policy. Administrators only.',
  },
  integrations: {
    name: 'Integrations',
    description:
      'Routes of the partner laboratory, authenticated by the API key in the `X-Api-Key` header: list of exams awaiting a result and result publishing; and of the digital signature provider: queue of documents to sign and signature submission. They use no session and return no personal data.',
  },
  attendance: {
    name: 'Attendance',
    description:
      'Attendance confirmation by the patient: through the reminder e-mail link, with no login, authorized by the link token, and through the app, with the patient role.',
  },
  documents: {
    name: 'Documents',
    description:
      'Public verification of prescriptions, certificates and declarations by the verification code printed on the PDF. Requires no login and returns only the masked CPF of the patient.',
  },
  assistant: {
    name: 'Assistant',
    description:
      'Saúde+ assistant: conversation stored per account, mode (`help` or `reports`) and role of the open area, first-use notice, daily message limit and confirmation of proposed actions. Answers come from Gemini (Google), which receives only what is needed: never exam content, chart, diagnosis, CPF or contacts. Requires login.',
  },
} as const;

export const tagList = Object.values(tags);
