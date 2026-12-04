import type { BookingStatus, VisitType } from '../../database/schema/bookings.js';
import type { ExamKind } from '../../database/schema/catalog.js';
import type { Role } from '../../database/schema/users.js';
import { EXAMPLE_ACCOUNT_ID, EXAMPLE_DOCTOR_EMAIL, EXAMPLE_PATIENT_EMAIL } from '../../lib/example-account.js';
import { WORKDAYS } from '../../lib/week.js';
import type { HealthMetricsInput } from '../appointments/appointments.model.js';
import type { ResultInput } from '../lab-integration/lab-integration.model.js';
import type { PatientIdentity } from '../users/user.repository.js';
import type { SeedAccount } from '../users/user.service.js';

export interface SpecialtySeed {
  name: string;
  council: string;
  appointmentDurationMin: number;
  en: { name: string };
}

export interface UnitSeed {
  name: string;
  address: string;
  phone: string;
  hours: { weekday: number; openMin: number; closeMin: number }[];
  en: { name: string };
}

export interface ExamTypeSeed {
  code: string;
  name: string;
  kind: ExamKind;
  durationMin: number;
  preparationNotes: string | null;
  en: { name: string; preparationNotes?: string };
}

export interface SpecialtyChoice {
  specialty: string;
  rqe?: string;
}

export interface DoctorProfileTarget extends SpecialtyChoice {
  unit: string;
  registryNumber: string;
  registryUf: string;
  otherSpecialties?: readonly SpecialtyChoice[];
}

const weekdays = (openMin: number, closeMin: number) => WORKDAYS.map((weekday) => ({ weekday, openMin, closeMin }));

export const SPECIALTIES: readonly SpecialtySeed[] = [
  { name: 'Clínica Geral', council: 'CRM', appointmentDurationMin: 30, en: { name: 'General Practice' } },
  { name: 'Cardiologia', council: 'CRM', appointmentDurationMin: 30, en: { name: 'Cardiology' } },
  { name: 'Dermatologia', council: 'CRM', appointmentDurationMin: 20, en: { name: 'Dermatology' } },
  { name: 'Nutrição', council: 'CRN', appointmentDurationMin: 40, en: { name: 'Nutrition' } },
  { name: 'Psicologia', council: 'CRP', appointmentDurationMin: 50, en: { name: 'Psychology' } },
];

export const UNITS: readonly UnitSeed[] = [
  {
    name: 'Unidade Central',
    address: 'Rua das Flores, 123 - Centro, São Paulo - SP',
    phone: '+551133334444',
    hours: [...weekdays(7 * 60, 19 * 60), { weekday: 6, openMin: 8 * 60, closeMin: 12 * 60 }],
    en: { name: 'Central Unit' },
  },
  {
    name: 'Unidade Sul',
    address: 'Av. Ipiranga, 987 - Zona Sul, São Paulo - SP',
    phone: '+551155556666',
    hours: weekdays(8 * 60, 18 * 60),
    en: { name: 'South Unit' },
  },
];

export const EXAM_TYPES: readonly ExamTypeSeed[] = [
  {
    code: 'hemograma',
    name: 'Hemograma',
    kind: 'lab',
    durationMin: 10,
    preparationNotes: null,
    en: { name: 'Complete blood count' },
  },
  {
    code: 'glicemia',
    name: 'Glicemia',
    kind: 'lab',
    durationMin: 10,
    preparationNotes: 'Jejum de 8 horas. Água é liberada.',
    en: { name: 'Blood glucose', preparationNotes: '8-hour fast. Water is allowed.' },
  },
  {
    code: 'colesterol',
    name: 'Colesterol',
    kind: 'lab',
    durationMin: 10,
    preparationNotes: 'Jejum de 12 horas e nada de álcool nas 72 horas anteriores.',
    en: { name: 'Cholesterol', preparationNotes: '12-hour fast and no alcohol in the previous 72 hours.' },
  },
  {
    code: 'ultrassom',
    name: 'Ultrassom',
    kind: 'imaging',
    durationMin: 30,
    preparationNotes: 'Para ultrassom abdominal, jejum de 6 horas.',
    en: { name: 'Ultrasound', preparationNotes: 'For abdominal ultrasound, 6-hour fast.' },
  },
  {
    code: 'raio_x',
    name: 'Raio-X',
    kind: 'imaging',
    durationMin: 15,
    preparationNotes: 'Retire objetos de metal.',
    en: { name: 'X-ray', preparationNotes: 'Remove metal objects.' },
  },
];

export const OFFERS: readonly { unit: string; examType: string; capacityPerSlot: number }[] = [
  { unit: 'Unidade Central', examType: 'hemograma', capacityPerSlot: 4 },
  { unit: 'Unidade Central', examType: 'glicemia', capacityPerSlot: 4 },
  { unit: 'Unidade Central', examType: 'colesterol', capacityPerSlot: 4 },
  { unit: 'Unidade Central', examType: 'ultrassom', capacityPerSlot: 2 },
  { unit: 'Unidade Central', examType: 'raio_x', capacityPerSlot: 2 },
  { unit: 'Unidade Sul', examType: 'hemograma', capacityPerSlot: 3 },
  { unit: 'Unidade Sul', examType: 'glicemia', capacityPerSlot: 3 },
  { unit: 'Unidade Sul', examType: 'ultrassom', capacityPerSlot: 1 },
];

export const EXAMPLE_PATIENT: SeedAccount = {
  fullName: 'Ana Maria Silva',
  email: EXAMPLE_PATIENT_EMAIL,
  password: 'paciente-demo-123',
  roles: ['patient'],
  identity: { cpf: '39053344705', sex: 'female', birthDate: '1986-03-12' },
};

export const EXAMPLE_DOCTOR: SeedAccount = {
  fullName: 'Dr. João Silveira',
  email: EXAMPLE_DOCTOR_EMAIL,
  password: 'medico-demo-123',
  roles: ['patient'],
};

export const EXAMPLE_DOCTOR_PROFILE: DoctorProfileTarget = {
  specialty: 'Clínica Geral',
  rqe: '41250',
  otherSpecialties: [{ specialty: 'Cardiologia', rqe: '41251' }],
  unit: 'Unidade Central',
  registryNumber: '999999',
  registryUf: 'SP',
};

export const EXAMPLE_MULTI_ID = EXAMPLE_ACCOUNT_ID;

export const EXAMPLE_MULTI_ROLES: readonly Role[] = ['admin', 'doctor', 'patient'];

export const EXAMPLE_MULTI: SeedAccount = {
  fullName: 'Admin Saúde+',
  email: 'admin@saudemais.com',
  password: 'completo-demo-123',
  roles: [...EXAMPLE_MULTI_ROLES],
};

export const EXAMPLE_MULTI_IDENTITY: PatientIdentity = { cpf: '48291573646', sex: 'male', birthDate: '1980-05-20' };

export const EXAMPLE_MULTI_PROFILE: DoctorProfileTarget = {
  specialty: 'Clínica Geral',
  unit: 'Unidade Sul',
  registryNumber: '888888',
  registryUf: 'SP',
};

export const SAMPLE_DOCTORS: readonly (DoctorProfileTarget & { fullName: string; email: string })[] = [
  {
    fullName: 'Dra. Ana Ferreira',
    email: 'ana.ferreira@saudemais.test',
    specialty: 'Nutrição',
    unit: 'Unidade Central',
    registryNumber: '45210',
    registryUf: 'SP',
  },
  {
    fullName: 'Dr. Carlos Mendes',
    email: 'carlos.mendes@saudemais.test',
    specialty: 'Cardiologia',
    unit: 'Unidade Central',
    registryNumber: '98321',
    registryUf: 'SP',
  },
  {
    fullName: 'Dra. Beatriz Lima',
    email: 'beatriz.lima@saudemais.test',
    specialty: 'Dermatologia',
    rqe: '18842',
    unit: 'Unidade Sul',
    registryNumber: '77104',
    registryUf: 'SP',
  },
  {
    fullName: 'Dr. Rafael Costa',
    email: 'rafael.costa@saudemais.test',
    specialty: 'Psicologia',
    unit: 'Unidade Sul',
    registryNumber: '61850',
    registryUf: 'SP',
  },
];

export const SAMPLE_PATIENTS: readonly Pick<SeedAccount, 'fullName' | 'email' | 'identity'>[] = [
  {
    fullName: 'Andreia Soares',
    email: 'andreia.soares@saudemais.test',
    identity: { cpf: '13579135759', sex: 'female', birthDate: '1979-08-21' },
  },
  {
    fullName: 'Beatriz Neves',
    email: 'beatriz.neves@saudemais.test',
    identity: { cpf: '24680246804', sex: 'female', birthDate: '1994-01-05' },
  },
  {
    fullName: 'Lucas Oliveira',
    email: 'lucas.oliveira@saudemais.test',
    identity: { cpf: '86420864240', sex: 'male', birthDate: '1988-11-30' },
  },
  {
    fullName: 'Paulo Silva',
    email: 'paulo.silva@saudemais.test',
    identity: { cpf: '97531975351', sex: 'male', birthDate: '1962-06-17' },
  },
  {
    fullName: 'Helena Duarte',
    email: 'helena.duarte@saudemais.test',
    identity: { cpf: '41852963719', sex: 'female', birthDate: '1951-02-08' },
  },
  {
    fullName: 'Marcos Pereira',
    email: 'marcos.pereira@saudemais.test',
    identity: { cpf: '73519628473', sex: 'male', birthDate: '1990-09-14' },
  },
];

export const SAMPLE_LAB = 'Laboratório de exemplo';

export type SampleResultSeed = Pick<ResultInput, 'status' | 'items' | 'report'>;

type Transition = Extract<BookingStatus, 'confirmed' | 'completed'>;

export type SampleBookingSeed = { dayOffset: number; minute: number } & (
  | {
      kind: 'appointment';
      visitType: VisitType;
      history: readonly ['pending', ...Transition[]];
      metrics?: HealthMetricsInput;
    }
  | {
      kind: 'exam';
      examType: string;
      history: readonly ['confirmed', ...Extract<Transition, 'completed'>[]];
      results?: readonly SampleResultSeed[];
    }
);

export const SAMPLE_TIME_OFF = { dayOffset: 13, reason: 'Congresso médico', sourceLocale: 'pt' } as const;

export const SAMPLE_BOOKINGS: readonly SampleBookingSeed[] = [
  { kind: 'appointment', visitType: 'routine', dayOffset: 2, minute: 9 * 60, history: ['pending'] },
  { kind: 'appointment', visitType: 'follow_up', dayOffset: 6, minute: 14 * 60, history: ['pending', 'confirmed'] },
  { kind: 'appointment', visitType: 'first_visit', dayOffset: 0, minute: 8 * 60, history: ['pending', 'confirmed'] },
  {
    kind: 'appointment',
    visitType: 'first_visit',
    dayOffset: -14,
    minute: 10 * 60,
    history: ['pending', 'confirmed', 'completed'],
    metrics: { systolic: 118, diastolic: 76, weightKg: 72.4 },
  },
  { kind: 'exam', examType: 'hemograma', dayOffset: 3, minute: 8 * 60, history: ['confirmed'] },
  {
    kind: 'appointment',
    visitType: 'exam_review',
    dayOffset: -3,
    minute: 11 * 60,
    history: ['pending', 'confirmed', 'completed'],
  },
  {
    kind: 'exam',
    examType: 'glicemia',
    dayOffset: -10,
    minute: 8 * 60,
    history: ['confirmed', 'completed'],
    results: [
      {
        status: 'final',
        items: [{ name: 'Glicose em jejum', value: 121, unit: 'mg/dL', referenceRange: '70 a 99', flag: 'high' }],
      },
      {
        status: 'amended',
        items: [
          { name: 'Glicose em jejum', value: 112, unit: 'mg/dL', referenceRange: '70 a 99', flag: 'high' },
          { name: 'Hemoglobina glicada', value: 5.4, unit: '%', referenceRange: '4,0 a 5,6', flag: 'normal' },
        ],
      },
    ],
  },
];
