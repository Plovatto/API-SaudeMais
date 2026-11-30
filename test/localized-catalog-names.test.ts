import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { examTypes, specialties, units } from '@/database/schema/catalog.js';
import { binary } from './support/binary.js';
import { createDoctor, setupClinic, type Clinic } from './support/doctors.js';
import { insertExam, offerOf } from './support/exams.js';
import { createLabKey, ISSUED_AT, publishResult, valueOf } from './support/lab.js';
import { insertAppointment, REPORT_PATIENT } from './support/report-bookings.js';
import { as, createAdmin } from './support/users.js';
import { workbookOf } from './support/xlsx.js';

const DOCTOR = 'Dra. Lívia Torres';
const PERIOD = { from: '2026-11-10', to: '2026-11-30' };

interface Named {
  name: string;
}

interface Place {
  specialty: Named | null;
  unit: Named;
}

interface Booking extends Place {
  id: string;
  examType: Named | null;
}

let context: Clinic;
let admin: string;
let doctor: { token: string; id: string };
let appointmentId: string;
let glicemiaId: string;
let ultrassomId: string;

const catalogTables = { specialty: specialties, unit: units, exam_type: examTypes };

async function forgetTranslations(entity: keyof typeof catalogTables, name: string) {
  const table = catalogTables[entity];
  const [row] = await context.db.select({ id: table.id }).from(table).where(eq(table.name, name));
  await context.db.execute(
    sql`delete from content_translations where entity_type = ${entity} and entity_id = ${row?.id ?? null}`,
  );
}

const read = (token: string, path: string, locale: string, query: Record<string, string> = {}) =>
  request(context.app).get(path).query(query).set(as(token)).set('Accept-Language', locale);

const body = async <T>(token: string, path: string, locale: string, query: Record<string, string> = {}) =>
  (await read(token, path, locale, query).expect(200)).body as T;

const names = (items: Named[]) => items.map(({ name }) => name);

beforeAll(async () => {
  context = await setupClinic();
  admin = await createAdmin(context, 'admin.nomes@email.com');
  const created = await createDoctor(context, 'livia.torres@email.com', DOCTOR, '77001');
  doctor = { token: created.token, id: created.doctor.id };
  await forgetTranslations('unit', 'Unidade Central');
  await forgetTranslations('exam_type', 'Ultrassom');
  const patientId = await valueOf<string>(context.db, sql`select id as value from users where email = ${REPORT_PATIENT}`);
  await insertAppointment(context.db, '2026-11-23T13:00:00.000Z', 'pending', { doctor: DOCTOR });
  appointmentId = await valueOf<string>(
    context.db,
    sql`select id as value from bookings where kind = 'appointment' and doctor_id = ${doctor.id}`,
  );
  await insertAppointment(context.db, '2026-11-12T13:00:00.000Z', 'completed', { doctor: 'Dr. João Silveira' });
  await insertAppointment(context.db, '2026-11-12T14:00:00.000Z', 'completed', { doctor: 'Dra. Beatriz Lima' });
  const glicemia = await offerOf(context, 'Unidade Sul', 'glicemia');
  glicemiaId = (await insertExam(context, { patientId, ...glicemia, startsAt: new Date('2026-11-24T12:00:00.000Z') })).id;
  const lab = await insertExam(context, {
    patientId,
    ...glicemia,
    startsAt: new Date('2026-11-18T12:00:00.000Z'),
    status: 'completed',
  });
  const imaging = await insertExam(context, {
    patientId,
    ...(await offerOf(context, 'Unidade Central', 'ultrassom')),
    startsAt: new Date('2026-11-19T12:00:00.000Z'),
    status: 'completed',
  });
  ultrassomId = imaging.id;
  const key = await createLabKey(context.app, admin);
  const result = (code: string, content: Record<string, unknown>) => ({
    externalId: `LAB-${code}`,
    examCode: code,
    status: 'final',
    issuedAt: ISSUED_AT,
    ...content,
  });
  const items = [{ name: 'Glicose', value: 90, unit: 'mg/dL', referenceRange: '70 a 99', flag: 'normal' }];
  await publishResult(context.app, key, result(lab.code, { items })).expect(201);
  await publishResult(context.app, key, result(imaging.code, { report: 'Sem alterações.' })).expect(201);
}, 60_000);

describe('catalog names outside the catalog', () => {
  it('lists doctors with the specialty and unit in the language of the request', async () => {
    const english = await body<{ items: (Place & { fullName: string })[] }>(context.patient, '/api/doctors', 'en');
    const portuguese = await body<{ items: (Place & { fullName: string })[] }>(context.patient, '/api/doctors', 'pt-BR');

    const place = ({ items }: { items: (Place & { fullName: string })[] }, fullName: string) => {
      const found = items.find((item) => item.fullName === fullName);
      return found && { specialty: found.specialty?.name, unit: found.unit.name };
    };
    expect(place(english, DOCTOR)).toEqual({ specialty: 'Cardiology', unit: 'Unidade Central' });
    expect(place(english, 'Dra. Beatriz Lima')).toEqual({ specialty: 'Dermatology', unit: 'South Unit' });
    expect(place(portuguese, DOCTOR)).toEqual({ specialty: 'Cardiologia', unit: 'Unidade Central' });
    expect(place(portuguese, 'Dra. Beatriz Lima')).toEqual({ specialty: 'Dermatologia', unit: 'Unidade Sul' });
  });

  it('shows the patient bookings and home with translated names and the original otherwise', async () => {
    const page = await body<{ items: Booking[] }>(context.patient, '/api/patient/bookings', 'en', {
      scope: 'upcoming',
    });
    const home = await body<{ upcoming: Booking[] }>(context.patient, '/api/patient/home', 'en');
    const portuguese = await body<{ items: Booking[] }>(context.patient, '/api/patient/bookings', 'pt-BR', {
      scope: 'upcoming',
    });

    const summary = (items: Booking[]) =>
      items.map(({ specialty, examType, unit }) => [specialty?.name ?? examType?.name, unit.name]);
    expect(summary(page.items)).toEqual([
      ['Cardiology', 'Unidade Central'],
      ['Blood glucose', 'South Unit'],
    ]);
    expect(summary(home.upcoming)).toEqual(summary(page.items));
    expect(summary(portuguese.items)).toEqual([
      ['Cardiologia', 'Unidade Central'],
      ['Glicemia', 'Unidade Sul'],
    ]);
    const past = await body<{ items: Booking[] }>(context.patient, '/api/patient/bookings', 'en', { scope: 'past' });
    expect(past.items.find(({ id }) => id === ultrassomId)?.examType?.name).toBe('Ultrassom');
  });

  it('shows the appointment detail with the specialty in the language of the request', async () => {
    const english = await body<Booking>(context.patient, `/api/appointments/${appointmentId}`, 'en');
    const portuguese = await body<Booking>(doctor.token, `/api/appointments/${appointmentId}`, 'pt-BR');

    expect([english.specialty?.name, english.unit.name]).toEqual(['Cardiology', 'Unidade Central']);
    expect([portuguese.specialty?.name, portuguese.unit.name]).toEqual(['Cardiologia', 'Unidade Central']);
  });

  it('shows the doctor agenda and home with names in the language of the request', async () => {
    const page = await body<{ items: Booking[] }>(doctor.token, '/api/doctor/appointments', 'en', { tab: 'pending' });
    const home = await body<{ pending: Booking[] }>(doctor.token, '/api/doctor/home', 'en');
    const portuguese = await body<{ items: Booking[] }>(doctor.token, '/api/doctor/appointments', 'pt-BR', {
      tab: 'pending',
    });

    expect(page.items.map(({ specialty, unit }) => [specialty?.name, unit.name])).toEqual([
      ['Cardiology', 'Unidade Central'],
    ]);
    expect(home.pending.map(({ specialty }) => specialty?.name)).toEqual(['Cardiology']);
    expect(portuguese.items.map(({ specialty }) => specialty?.name)).toEqual(['Cardiologia']);
  });

  it('shows the exam booking with the exam name and preparation in the language of the request', async () => {
    type Exam = { examType: Named & { preparationNotes: string | null }; unit: Named };
    const english = await body<Exam>(context.patient, `/api/exam-bookings/${glicemiaId}`, 'en');
    const portuguese = await body<Exam>(context.patient, `/api/exam-bookings/${glicemiaId}`, 'pt-BR');
    const untranslated = await body<Exam>(context.patient, `/api/exam-bookings/${ultrassomId}`, 'en');

    expect(english.examType).toMatchObject({ name: 'Blood glucose', preparationNotes: '8-hour fast. Water is allowed.' });
    expect(english.unit.name).toBe('South Unit');
    expect(portuguese.examType.name).toBe('Glicemia');
    expect(portuguese.unit.name).toBe('Unidade Sul');
    expect(untranslated.examType.name).toBe('Ultrassom');
    expect(untranslated.examType.preparationNotes).toBe('Para ultrassom abdominal, jejum de 6 horas.');
    expect(untranslated.unit.name).toBe('Unidade Central');
  });

  it('shows the exam results with the exam name in the language of the request', async () => {
    type Summary = { bookingId: string; examType: Named };
    type Result = { booking: { examType: Named; unit: Named } };
    const english = await body<{ items: Summary[] }>(context.patient, '/api/patient/exam-results', 'en');
    const portuguese = await body<{ items: Summary[] }>(context.patient, '/api/patient/exam-results', 'pt-BR');

    expect(english.items.map(({ examType }) => examType.name)).toEqual(['Ultrassom', 'Blood glucose']);
    expect(portuguese.items.map(({ examType }) => examType.name)).toEqual(['Ultrassom', 'Glicemia']);
    const labId = english.items[1]?.bookingId ?? '';
    const result = await body<Result>(context.patient, `/api/patient/exam-results/${labId}`, 'en');
    expect([result.booking.examType.name, result.booking.unit.name]).toEqual(['Blood glucose', 'South Unit']);
    const pdf = await read(context.patient, `/api/patient/exam-results/${labId}/pdf`, 'en')
      .buffer(true)
      .parse(binary)
      .expect(200);
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('ranks the report lists by count and then by the name in the language of the request', async () => {
    type Report = { topSpecialties: Named[]; topExamTypes: Named[] };
    type Insights = { units: Named[] };
    const english = await body<Report>(admin, '/api/admin/reports', 'en', PERIOD);
    const portuguese = await body<Report>(admin, '/api/admin/reports', 'pt-BR', PERIOD);
    const englishUnits = await body<Insights>(admin, '/api/admin/reports/insights', 'en', PERIOD);
    const portugueseUnits = await body<Insights>(admin, '/api/admin/reports/insights', 'pt-BR', PERIOD);

    expect(names(english.topSpecialties)).toEqual(['Cardiology', 'Dermatology', 'General Practice']);
    expect(names(portuguese.topSpecialties)).toEqual(['Cardiologia', 'Clínica Geral', 'Dermatologia']);
    expect(names(english.topExamTypes)).toEqual(['Blood glucose', 'Ultrassom']);
    expect(names(englishUnits.units)).toEqual(['South Unit', 'Unidade Central']);
    expect(names(portugueseUnits.units)).toEqual(['Unidade Central', 'Unidade Sul']);
  });

  it('exports the report names in the language of the request', async () => {
    const download = async (locale: string) =>
      workbookOf(
        (
          await read(admin, '/api/admin/reports/export', locale, { ...PERIOD, format: 'xlsx' })
            .buffer(true)
            .parse(binary)
            .expect(200)
        ).body as Buffer,
      );
    const english = await download('en');
    const portuguese = await download('pt-BR');

    const firstColumn = (rows: unknown[][]) => rows.map((row) => row[0]);
    expect(firstColumn(english.section('Most requested specialties').rows)).toEqual([
      'Cardiology',
      'Dermatology',
      'General Practice',
    ]);
    expect(firstColumn(english.section('Most requested exams').rows)).toEqual(['Blood glucose', 'Ultrassom']);
    expect(firstColumn(english.section('Bookings by unit').rows)).toEqual(['South Unit', 'Unidade Central']);
    expect(firstColumn(portuguese.section('Especialidades mais procuradas').rows)).toEqual([
      'Cardiologia',
      'Clínica Geral',
      'Dermatologia',
    ]);
  });

  it('shows the doctor profile of a user to the admin in the language of the request', async () => {
    type Detail = { doctorProfile: { specialties: { name: string }[]; unitName: string } };
    const english = await body<Detail>(admin, `/api/admin/users/${doctor.id}`, 'en');
    const portuguese = await body<Detail>(admin, `/api/admin/users/${doctor.id}`, 'pt-BR');

    expect(english.doctorProfile).toMatchObject({
      specialties: [{ name: 'Cardiology' }],
      unitName: 'Unidade Central',
    });
    expect(portuguese.doctorProfile).toMatchObject({
      specialties: [{ name: 'Cardiologia' }],
      unitName: 'Unidade Central',
    });
  });
});
