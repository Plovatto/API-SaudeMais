import { eq, sql } from 'drizzle-orm';
import type { Database } from '@/database/pg-client.js';
import { bookings } from '@/database/schema/bookings.js';
import { clinicalNotes, clinicalNoteVersions } from '@/database/schema/visit-records.js';
import type { NoteTexts } from '@/modules/visit-records/visit-records.repository.js';
import request from 'supertest';
import { expect } from 'vitest';
import { agendaHelpers, type Attending, type Item } from './agenda.js';
import { slot } from './bookings.js';
import { createDoctor, setupClinic, type Clinic } from './doctors.js';
import { as, signUp } from './users.js';

export interface VisitRecordsParty {
  context: Clinic;
  party: Attending;
  colleague: Attending;
  stranger: string;
}

export async function setupVisitRecords(prefix: string, licence: number): Promise<VisitRecordsParty> {
  const context = await setupClinic();
  const owner = await createDoctor(context, `${prefix}.medico@email.com`, 'Dra. Registro Teste', String(licence));
  const other = await createDoctor(context, `${prefix}.colega@email.com`, 'Dr. Colega Teste', String(licence + 1));
  const strangerDoctor = await createDoctor(context, `${prefix}.estranho@email.com`, 'Dr. Estranho Teste', String(licence + 2));
  const patient = await signUp(context.app, `${prefix}.paciente@email.com`);
  return {
    context,
    party: { patient, doctor: owner.token, owner: owner.doctor },
    colleague: { patient, doctor: other.token, owner: other.doctor },
    stranger: strangerDoctor.token,
  };
}

export function visitRecordsHelpers(getContext: () => Clinic) {
  const agenda = agendaHelpers(getContext);
  let counter = 0;
  return {
    agenda,
    visitRecord: (token: string, id: string) =>
      request(getContext().app).get(`/api/appointments/${id}/record`).set(as(token)),
    editNote: (token: string, id: string, body: Record<string, unknown>) =>
      request(getContext().app).patch(`/api/appointments/${id}/record/note`).set(as(token)).send(body),
    async completed(attending: Attending, body: Record<string, unknown> = {}, status = 200): Promise<Item> {
      counter += 1;
      const minutes = 11 * 60 + (counter % 6) * 30;
      const time = `${String(Math.floor(minutes / 60))}:${String(minutes % 60).padStart(2, '0')}`;
      const day = `2026-12-${String(14 + Math.floor(counter / 6)).padStart(2, '0')}`;
      const awaiting = await agenda.started(attending, slot(day, time), slot('2026-11-19', time));
      const response = await agenda.record(attending.doctor, 'complete', awaiting.id, {
        startsAt: awaiting.startsAt,
        ...body,
      });
      expect(response.status).toBe(status);
      return awaiting;
    },
    countOf: async (table: string, bookingId: string) =>
      (
        await getContext().db.execute<{ total: number }>(
          sql`select count(*)::int as total from ${sql.identifier(table)} where booking_id = ${bookingId}`,
        )
      ).rows[0]?.total,
  };
}

export async function insertNote(
  db: Database,
  bookingId: string,
  texts: Partial<NoteTexts>,
  { createdAt = new Date(), updatedAt = createdAt }: { createdAt?: Date; updatedAt?: Date } = {},
) {
  const [booking] = await db.select({ doctorId: bookings.doctorId }).from(bookings).where(eq(bookings.id, bookingId));
  if (!booking?.doctorId) throw new Error('The appointment has no doctor');
  await db
    .insert(clinicalNoteVersions)
    .values({ bookingId, version: 1, authorId: booking.doctorId, ...texts, createdAt: updatedAt });
  await db.insert(clinicalNotes).values({ bookingId, version: 1, createdAt, updatedAt });
}
