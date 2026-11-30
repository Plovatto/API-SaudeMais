import type { VisitType } from '../../database/schema/bookings.js';
import type { AllergyCategory, AllergySeverity, EntrySource, ProblemVerification } from '../../database/schema/clinical-lists.js';
import type { DiagnosisVerification } from '../../database/schema/icd-codes.js';
import type { HealthMetricsInput } from '../appointments/appointments.model.js';
import type { ClinicalNoteInput } from '../visit-records/visit-records.model.js';

type NoteTexts = Omit<ClinicalNoteInput, 'diagnoses'>;

export const SAMPLE_SIGNER = 'Assinador de exemplo';

export type DemoVisitStep = 'confirmed' | 'arrived' | 'started' | 'completed';

export type DemoSlot = { fromNowMin: number } | { dayOffset: number; minute: number };

export interface DemoDocument {
  kind: 'prescription' | 'certificate' | 'attendance_declaration';
  content: Record<string, unknown>;
  sign: boolean;
}

export interface DemoVisit {
  patient: string;
  slot: DemoSlot;
  visitType: VisitType;
  specialty?: string;
  step: DemoVisitStep;
  note?: NoteTexts;
  diagnoses?: readonly { icd: string; verification: DiagnosisVerification }[];
  editedNote?: NoteTexts;
  addendum?: string;
  examRequests?: readonly string[];
  followUpDays?: number;
  metrics?: HealthMetricsInput;
  documents?: readonly DemoDocument[];
}

export interface DemoAllergy {
  substance: string;
  category: AllergyCategory;
  severity: AllergySeverity;
  reaction?: string;
  source: EntrySource;
}

export interface DemoProblem {
  icd: string;
  verification: ProblemVerification;
  onsetDaysAgo?: number;
  resolvedDaysAgo?: number;
}

export interface DemoMedication {
  name: string;
  dose?: string;
  instructions?: string;
  startedDaysAgo?: number;
  stoppedDaysAgo?: number;
  source: EntrySource;
}

export interface DemoChart {
  patient: string;
  noKnownAllergies?: EntrySource;
  allergies?: readonly DemoAllergy[];
  problems?: readonly DemoProblem[];
  medications?: readonly DemoMedication[];
}

const ANA = 'paciente@saudemais.test';
const PAULO = 'paulo.silva@saudemais.test';
const ANDREIA = 'andreia.soares@saudemais.test';
const LUCAS = 'lucas.oliveira@saudemais.test';
const BEATRIZ = 'beatriz.neves@saudemais.test';
const HELENA = 'helena.duarte@saudemais.test';
const MARCOS = 'marcos.pereira@saudemais.test';

export const DEMO_VISITS: readonly DemoVisit[] = [
  {
    patient: PAULO,
    slot: { dayOffset: -35, minute: 9 * 60 },
    visitType: 'first_visit',
    specialty: 'Cardiologia',
    step: 'completed',
    note: {
      chiefComplaint: 'Pressão alta em medidas na farmácia e cansaço aos esforços.',
      findings: 'PA 152/96 mmHg, sem edema, ausculta cardíaca normal.',
      plan: 'Iniciar losartana, pedir exames de rotina e reavaliar em 30 dias.',
      patientInstructions: 'Reduzir o sal, caminhar 30 minutos por dia e medir a pressão duas vezes por semana.',
      assessment: 'Hipertensão arterial estágio 2, sem lesão de órgão-alvo aparente.',
    },
    diagnoses: [{ icd: 'I10', verification: 'confirmed' }],
    examRequests: ['glicemia', 'colesterol'],
    followUpDays: 30,
    metrics: { systolic: 152, diastolic: 96, weightKg: 88.5 },
  },
  {
    patient: PAULO,
    slot: { fromNowMin: -120 },
    visitType: 'follow_up',
    step: 'completed',
    note: {
      chiefComplaint: 'Retorno: sem queixas, dorme mal há algumas semanas.',
      findings: 'PA 134/86 mmHg. Glicemia de jejum de 128 mg/dL.',
      plan: 'Manter losartana, iniciar metformina e tratar a insônia por curto prazo.',
      patientInstructions: 'Tomar a metformina depois do almoço e evitar telas antes de dormir.',
      assessment: 'Diabetes tipo 2 recém-diagnosticado; insônia inicial, provavelmente ligada à ansiedade.',
    },
    diagnoses: [
      { icd: 'E11.9', verification: 'confirmed' },
      { icd: 'G47.0', verification: 'hypothesis' },
    ],
    editedNote: {
      plan: 'Manter losartana, iniciar metformina e zolpidem por 14 dias; reavaliar sono e glicemia em 30 dias.',
    },
    metrics: { systolic: 134, diastolic: 86, weightKg: 86.9 },
    documents: [
      {
        kind: 'prescription',
        sign: true,
        content: {
          type: 'simple',
          items: [
            { medication: 'Losartana 50 mg', dosage: '1 comprimido pela manhã', quantity: '30 comprimidos' },
            {
              medication: 'Metformina 850 mg',
              dosage: '1 comprimido após o almoço',
              instructions: 'Tomar com alimento.',
              quantity: '30 comprimidos',
            },
          ],
        },
      },
      {
        kind: 'prescription',
        sign: false,
        content: {
          type: 'special_control',
          patientAddress: 'Rua dos Ipês, 45, Vila Mariana, São Paulo/SP',
          items: [{ medication: 'Zolpidem 10 mg', dosage: '1 comprimido ao deitar', quantity: '14 comprimidos' }],
        },
      },
    ],
  },
  {
    patient: HELENA,
    slot: { dayOffset: -60, minute: 14 * 60 },
    visitType: 'routine',
    step: 'completed',
    note: {
      chiefComplaint: 'Acompanhamento de hipertensão e diabetes.',
      findings: 'PA 128/80 mmHg, pés sem lesões.',
      plan: 'Manter medicações e repetir hemoglobina glicada.',
      patientInstructions: 'Manter a dieta e trazer os exames no retorno.',
      assessment: 'Hipertensão e diabetes controlados; dislipidemia em tratamento.',
    },
    diagnoses: [
      { icd: 'I10', verification: 'confirmed' },
      { icd: 'E11.9', verification: 'confirmed' },
      { icd: 'E78.0', verification: 'confirmed' },
    ],
    addendum: 'Hemoglobina glicada de 6,8% recebida por telefone; mantida a conduta.',
    examRequests: ['hemograma'],
    metrics: { systolic: 128, diastolic: 80, weightKg: 71.2 },
    documents: [{ kind: 'attendance_declaration', sign: false, content: { note: 'Acompanhada da filha.' } }],
  },
  {
    patient: HELENA,
    slot: { dayOffset: -1, minute: 15 * 60 },
    visitType: 'follow_up',
    step: 'confirmed',
  },
  {
    patient: MARCOS,
    slot: { dayOffset: -10, minute: 10 * 60 },
    visitType: 'first_visit',
    step: 'completed',
    note: {
      chiefComplaint: 'Dor de garganta e febre há dois dias.',
      findings: 'Hiperemia de orofaringe, sem placas. Temperatura 38,2 °C.',
      plan: 'Quadro viral; sintomáticos e afastamento curto.',
      patientInstructions: 'Repouso, bastante líquido e voltar se a febre passar de três dias.',
      assessment: 'Infecção viral de vias aéreas superiores.',
    },
    diagnoses: [{ icd: 'J06.9', verification: 'confirmed' }],
    documents: [
      { kind: 'certificate', sign: true, content: { days: 2, includeCid: true, cid: 'J06.9', note: 'Repouso domiciliar.' } },
    ],
  },
  { patient: ANDREIA, slot: { fromNowMin: -30 }, visitType: 'routine', step: 'started' },
  { patient: LUCAS, slot: { fromNowMin: 30 }, visitType: 'first_visit', step: 'arrived' },
  { patient: BEATRIZ, slot: { fromNowMin: 90 }, visitType: 'routine', step: 'confirmed' },
];

export const EXAMPLE_PATIENT_DOCUMENTS: readonly { dayOffset: number; documents: readonly DemoDocument[] }[] = [
  {
    dayOffset: -14,
    documents: [
      {
        kind: 'prescription',
        sign: true,
        content: {
          type: 'antimicrobial',
          patientAge: 40,
          patientSex: 'female',
          items: [
            {
              medication: 'Nitrofurantoína 100 mg',
              dosage: '1 cápsula de 6 em 6 horas',
              instructions: 'Tomar por 7 dias, mesmo se os sintomas melhorarem.',
              quantity: '28 cápsulas',
            },
          ],
        },
      },
      { kind: 'certificate', sign: true, content: { days: 1, includeCid: false, note: 'Comparecimento e repouso.' } },
    ],
  },
  {
    dayOffset: -3,
    documents: [
      {
        kind: 'prescription',
        sign: false,
        content: {
          type: 'simple',
          items: [{ medication: 'Loratadina 10 mg', dosage: '1 comprimido à noite', quantity: '30 comprimidos' }],
        },
      },
    ],
  },
];

export const DEMO_CHARTS: readonly DemoChart[] = [
  {
    patient: ANA,
    allergies: [
      {
        substance: 'Dipirona',
        category: 'medication',
        severity: 'severe',
        reaction: 'Urticária no corpo todo e falta de ar.',
        source: 'doctor',
      },
      { substance: 'Camarão', category: 'food', severity: 'moderate', reaction: 'Coceira na boca.', source: 'patient' },
    ],
    problems: [
      { icd: 'J30.4', verification: 'confirmed', onsetDaysAgo: 4100 },
      { icd: 'K21.9', verification: 'hypothesis' },
      { icd: 'N39.0', verification: 'confirmed', onsetDaysAgo: 320, resolvedDaysAgo: 306 },
    ],
    medications: [
      { name: 'Loratadina', dose: '10 mg', instructions: '1 comprimido à noite nas crises.', source: 'doctor' },
      { name: 'Omeprazol', dose: '20 mg', instructions: 'Em jejum, quando tem azia.', source: 'patient' },
      { name: 'Nitrofurantoína', dose: '100 mg', startedDaysAgo: 320, stoppedDaysAgo: 313, source: 'doctor' },
    ],
  },
  {
    patient: PAULO,
    allergies: [
      { substance: 'Penicilina', category: 'medication', severity: 'severe', reaction: 'Edema de glote.', source: 'doctor' },
    ],
    problems: [
      { icd: 'I10', verification: 'confirmed', onsetDaysAgo: 60 },
      { icd: 'E11.9', verification: 'confirmed' },
      { icd: 'G47.0', verification: 'hypothesis' },
    ],
    medications: [
      { name: 'Losartana', dose: '50 mg', instructions: '1 comprimido pela manhã.', source: 'doctor' },
      { name: 'Metformina', dose: '850 mg', instructions: '1 comprimido após o almoço.', source: 'doctor' },
      { name: 'Ácido acetilsalicílico', dose: '100 mg', stoppedDaysAgo: 40, source: 'patient' },
    ],
  },
  {
    patient: HELENA,
    allergies: [{ substance: 'Sulfa', category: 'medication', severity: 'moderate', reaction: 'Manchas na pele.', source: 'doctor' }],
    problems: [
      { icd: 'I10', verification: 'confirmed', onsetDaysAgo: 6800 },
      { icd: 'E11.9', verification: 'confirmed', onsetDaysAgo: 5250 },
      { icd: 'E78.0', verification: 'confirmed' },
      { icd: 'J18.9', verification: 'confirmed', onsetDaysAgo: 545, resolvedDaysAgo: 527 },
    ],
    medications: [
      { name: 'Enalapril', dose: '10 mg', instructions: '1 comprimido de 12 em 12 horas.', source: 'doctor' },
      { name: 'Sinvastatina', dose: '20 mg', instructions: '1 comprimido à noite.', source: 'doctor' },
      { name: 'Insulina NPH', dose: '10 UI', instructions: 'Antes do café da manhã.', source: 'patient' },
    ],
  },
  { patient: ANDREIA, noKnownAllergies: 'patient', problems: [{ icd: 'M54.5', verification: 'confirmed', resolvedDaysAgo: 105 }] },
  {
    patient: LUCAS,
    allergies: [{ substance: 'Látex', category: 'environment', severity: 'mild', reaction: 'Vermelhidão nas mãos.', source: 'patient' }],
    medications: [{ name: 'Vitamina D', dose: '2.000 UI', instructions: '1 cápsula por dia.', source: 'patient' }],
  },
  { patient: BEATRIZ, problems: [{ icd: 'F41.1', verification: 'hypothesis' }] },
  { patient: MARCOS, noKnownAllergies: 'doctor', problems: [{ icd: 'J06.9', verification: 'confirmed', resolvedDaysAgo: 4 }] },
];
