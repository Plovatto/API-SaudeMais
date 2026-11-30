import { and, desc, eq, gt, gte, inArray, isNotNull, or, sql, type SQL } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { bookings, isActiveFuture, isAwaitingRecord } from '../../database/schema/bookings.js';
import { healthMetrics } from '../../database/schema/health-metrics.js';
import { users } from '../../database/schema/users.js';
import { recordAudit, type Actor } from '../../lib/audit.js';
import { DAY } from '../../lib/time.js';
import { metricColumns } from '../appointments/appointments.repository.js';
import { countWhere } from '../bookings/bookings.repository.js';
import { patientMetrics } from '../patient-bookings/patient-bookings.repository.js';
import { doctorMayRead } from '../visit-records/visit-records.repository.js';
import { readEncounters } from './patient-chart.encounters.js';
import { readExams } from './patient-chart.exams.js';
import type { ChartScope } from './patient-chart.keyset.js';
import { CARE_LINK_DAYS, METRIC_SERIES, type EncounterFilter, type ExamFilter } from './patient-chart.model.js';
import { shownName } from '../users/user.repository.js';

export type ChartSection =
  | 'summary'
  | 'encounters'
  | 'exams'
  | 'clinical_summary'
  | 'allergies'
  | 'problems'
  | 'medications';

export type ChartRead = Pick<ChartScope, 'now' | 'locale' | 'after' | 'limit'>;

const auditedSnapshot = { isolationLevel: 'repeatable read' } as const;

const careLinkWith = (doctorId: string, patientId: string, now: Date): SQL | undefined =>
  and(
    eq(bookings.kind, 'appointment'),
    eq(bookings.doctorId, doctorId),
    eq(bookings.patientId, patientId),
    or(
      and(eq(bookings.status, 'pending'), gt(bookings.startsAt, now)),
      and(
        inArray(bookings.status, ['confirmed', 'completed']),
        gte(bookings.startsAt, new Date(now.getTime() - CARE_LINK_DAYS * DAY)),
      ),
    ),
  );

export async function hasCareLink(tx: Pick<Transaction, '$count'>, doctorId: string, patientId: string, now: Date) {
  return (await tx.$count(bookings, careLinkWith(doctorId, patientId, now))) > 0;
}

export async function openChart(tx: Transaction, patientId: string, actor: Actor, now: Date, section: ChartSection) {
  if (!(await hasCareLink(tx, actor.actorId, patientId, now))) return false;
  await recordAudit(tx, {
    ...actor,
    action: 'patient_chart.read',
    entityType: 'user',
    entityId: patientId,
    metadata: { section },
  });
  return true;
}

async function seriesOf(tx: Transaction, patientId: string, present: SQL) {
  const rows = await tx
    .select(metricColumns)
    .from(healthMetrics)
    .innerJoin(bookings, eq(bookings.id, healthMetrics.bookingId))
    .where(and(eq(bookings.patientId, patientId), present))
    .orderBy(desc(healthMetrics.recordedAt), desc(healthMetrics.bookingId))
    .limit(METRIC_SERIES);
  return rows.reverse().map((row) => ({ ...row, recordedAt: row.recordedAt.toISOString() }));
}

export class PatientChartRepository {
  constructor(private readonly db: Database) {}

  summary(patientId: string, actor: Actor, now: Date) {
    return this.db.transaction(async (tx) => {
      if (!(await openChart(tx, patientId, actor, now, 'summary'))) return undefined;
      const [patient] = await tx
        .select({
          id: users.id,
          fullName: shownName(),
          birthDate: users.birthDate,
          sex: users.sex,
          cpf: users.cpf,
          phone: users.phone,
          email: sql<string>`${users.email}`,
        })
        .from(users)
        .where(eq(users.id, patientId));
      if (!patient) return undefined;
      const [counts] = await tx
        .select({
          completed: countWhere(eq(bookings.status, 'completed')),
          noShow: countWhere(eq(bookings.status, 'no_show')),
          upcoming: countWhere(isActiveFuture(now)),
          awaitingRecord: countWhere(isAwaitingRecord(now)),
        })
        .from(bookings)
        .where(and(eq(bookings.patientId, patientId), eq(bookings.kind, 'appointment')));
      const pressure = await seriesOf(tx, patientId, isNotNull(healthMetrics.systolic));
      const weight = await seriesOf(tx, patientId, isNotNull(healthMetrics.weightKg));
      return {
        patient,
        counts: counts ?? { completed: 0, noShow: 0, upcoming: 0, awaitingRecord: 0 },
        metrics: await patientMetrics(tx, patientId),
        series: {
          bloodPressure: pressure.flatMap(({ systolic, diastolic, recordedAt }) =>
            systolic !== null && diastolic !== null ? [{ systolic, diastolic, recordedAt }] : [],
          ),
          weight: weight.flatMap(({ weightKg, recordedAt }) =>
            weightKg !== null ? [{ kg: weightKg, recordedAt }] : [],
          ),
        },
      };
    }, auditedSnapshot);
  }

  encounters(patientId: string, actor: Actor, read: ChartRead, filter: EncounterFilter) {
    return this.read(patientId, actor, read, 'encounters', async (scope) => {
      const page = await readEncounters(scope, filter);
      for (const { entry } of page.rows) {
        if (entry.kind !== 'appointment' || !entry.note) continue;
        await recordAudit(scope.tx, { ...actor, action: 'clinical_note.read', entityType: 'clinical_note', entityId: entry.id });
      }
      return page;
    });
  }

  exams(patientId: string, actor: Actor, read: ChartRead, status: ExamFilter) {
    return this.read(patientId, actor, read, 'exams', (scope) => readExams(scope, status));
  }

  private read<T>(
    patientId: string,
    actor: Actor,
    { now, locale, after, limit }: ChartRead,
    section: ChartSection,
    load: (scope: ChartScope) => Promise<T>,
  ) {
    return this.db.transaction(async (tx) => {
      if (!(await openChart(tx, patientId, actor, now, section))) return undefined;
      const mayReadRecords = await doctorMayRead(tx, actor.actorId, patientId, now);
      return load({ tx, patientId, doctorId: actor.actorId, now, locale, after, mayReadRecords, limit });
    }, auditedSnapshot);
  }
}
