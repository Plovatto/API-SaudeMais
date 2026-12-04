import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { slot } from './support/bookings.js';
import { doctorNamed, setupClinic, type Clinic, type Doctor } from './support/doctors.js';
import { as, createPatient } from './support/users.js';

interface Appointment {
  id: string;
  startsAt: string;
}

let context: Clinic;
let carlos: Doctor;

beforeAll(async () => {
  context = await setupClinic();
  carlos = await doctorNamed(context, 'Dr. Carlos Mendes');
}, 60_000);

const book = (token: string, startsAt: string) =>
  request(context.app)
    .post('/api/appointments')
    .set(as(token))
    .send({ doctorId: carlos.id, specialtyId: carlos.specialty.id, visitType: 'first_visit', startsAt });

describe('patient booking and cancelling loop', () => {
  it('stops one patient from notifying a doctor over and over, without touching other patients', async () => {
    const patient = await createPatient(context, 'repete@email.com');
    const bystander = await createPatient(context, 'vizinha@email.com');
    const created = (await book(patient, slot('2026-11-24', '11:00')).expect(201)).body as Appointment;
    const cancel = (token: string) =>
      request(context.app)
        .post(`/api/appointments/${created.id}/cancel`)
        .set(as(token))
        .send({ startsAt: created.startsAt });

    const statuses: number[] = [];
    for (let attempt = 0; attempt < 29; attempt += 1) statuses.push((await cancel(patient)).status);

    expect(statuses).not.toContain(429);
    expect((await cancel(patient)).status).toBe(429);
    expect((await book(patient, slot('2026-11-24', '11:30'))).status).toBe(429);
    await book(bystander, slot('2026-11-24', '12:00')).expect(201);
  });
});
