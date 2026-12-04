import { and, count, eq, inArray, isNull, ne, notInArray, or, sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../database/pg-client.js';
import { bookingEvents, bookings } from '../../database/schema/bookings.js';
import { examTypes, specialties, unitExamOffers, unitHours, units } from '../../database/schema/catalog.js';
import type { TranslatableEntity, TranslatableField } from '../../database/schema/content-translations.js';
import { doctorProfiles, doctorSpecialties } from '../../database/schema/doctor-profiles.js';
import { doctorTimeOff } from '../../database/schema/doctor-schedule.js';
import { integrationClients } from '../../database/schema/integration-clients.js';
import { emailPreferences } from '../../database/schema/email-preferences.js';
import { problems } from '../../database/schema/clinical-lists.js';
import { icdCodes } from '../../database/schema/icd-codes.js';
import { sessions } from '../../database/schema/sessions.js';
import { userRoles, users, type Role } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';
import { isUniqueViolation } from '../../lib/pg-errors.js';
import type { HealthMetricsInput } from '../appointments/appointments.model.js';
import { saveTranslations } from '../content-translations/content-translations.repository.js';
import { insertMetrics } from '../appointments/appointments.repository.js';
import type { FieldTexts, SourceTexts } from '../content-translations/content-translations.texts.js';
import { insertSpecialties, type DoctorSpecialtyInput } from '../doctors/doctor-specialties.js';
import { freeLanes, lanesInUse } from '../exam-bookings/exam-bookings.repository.js';
import { ICD10_SYSTEM, ICD10_VERSION } from '../icd-codes/icd-codes.catalog.js';
import type { PatientIdentity } from '../users/user.repository.js';
import { SPECIALTIES, type ExamTypeSeed, type SampleResultSeed, type SpecialtySeed, type UnitSeed } from './seed.data.js';

interface SpecialtyRef {
  id: string;
  council: string;
  isActive: boolean;
}

interface UnitRef {
  id: string;
  isActive: boolean;
}

interface DoctorProfileSeed {
  userId: string;
  specialty: SpecialtyRef;
  specialties: DoctorSpecialtyInput[];
  unitId: string;
  registryNumber: string;
  registryUf: string;
  now: Date;
}

export interface ExampleAccountSpec {
  id: string;
  fullName: string;
  email: string;
  passwordHash: string;
  roles: readonly Role[];
  specialtyId: string;
  council: string;
  unitId: string;
  registryNumber: string;
  registryUf: string;
  identity: PatientIdentity;
}

const profileKey = { userId: doctorProfiles.userId };

export interface SampleBooking {
  booking: Omit<typeof bookings.$inferInsert, 'examTypeId' | 'lane'>;
  exam?: { examTypeId: string; capacity: number };
  events: Omit<typeof bookingEvents.$inferInsert, 'bookingId'>[];
  metrics?: HealthMetricsInput | undefined;
  results: readonly SampleResultSeed[];
}

async function insertSampleBooking(tx: Transaction, { booking, exam, events, metrics }: SampleBooking) {
  const { startsAt, endsAt } = booking;
  const offer = exam && { unitId: booking.unitId, examTypeId: exam.examTypeId };
  const [lane] = offer
    ? freeLanes(exam.capacity, await lanesInUse(tx, offer, { from: startsAt, to: endsAt }), startsAt, endsAt)
    : [];
  if (offer && lane === undefined) return undefined;
  const [inserted] = await tx
    .insert(bookings)
    .values({ ...booking, ...offer, lane })
    .onConflictDoNothing()
    .returning({ id: bookings.id });
  if (!inserted) return undefined;
  await tx.insert(bookingEvents).values(events.map((event) => ({ ...event, bookingId: inserted.id })));
  if (metrics) await insertMetrics(tx, inserted.id, metrics, endsAt);
  return inserted.id;
}

export class SeedRepository {
  constructor(private readonly db: Database) {}

  async ensureSpecialty({ en, ...seed }: SpecialtySeed): Promise<SpecialtyRef | undefined> {
    await this.db.insert(specialties).values(seed).onConflictDoNothing();
    const [row] = await this.db
      .select({
        id: specialties.id,
        council: specialties.council,
        isActive: specialties.isActive,
        name: specialties.name,
        sourceLocale: specialties.sourceLocale,
      })
      .from(specialties)
      .where(eq(specialties.name, seed.name));
    if (!row) return undefined;
    const { name, sourceLocale, ...ref } = row;
    await this.ensureEnglish('specialty', row.id, sourceLocale, { name }, en);
    return ref;
  }

  specialtyNamed(name: string): Promise<SpecialtyRef | undefined> {
    const seed = SPECIALTIES.find((specialty) => specialty.name === name);
    return seed ? this.ensureSpecialty(seed) : Promise.resolve(undefined);
  }

  async ensureUnit({ hours, en, ...seed }: UnitSeed): Promise<UnitRef | undefined> {
    const [created] = await this.db.insert(units).values(seed).onConflictDoNothing().returning({ id: units.id });
    if (created) await this.db.insert(unitHours).values(hours.map((hour) => ({ ...hour, unitId: created.id })));
    const [row] = await this.db
      .select({ id: units.id, isActive: units.isActive, name: units.name, sourceLocale: units.sourceLocale })
      .from(units)
      .where(eq(units.name, seed.name));
    if (!row) return undefined;
    await this.ensureEnglish('unit', row.id, row.sourceLocale, { name: row.name }, en);
    return { id: row.id, isActive: row.isActive };
  }

  async ensureExamType({ en, ...seed }: ExamTypeSeed): Promise<string | undefined> {
    await this.db.insert(examTypes).values(seed).onConflictDoNothing();
    const [row] = await this.db
      .select({
        id: examTypes.id,
        name: examTypes.name,
        preparationNotes: examTypes.preparationNotes,
        sourceLocale: examTypes.sourceLocale,
      })
      .from(examTypes)
      .where(eq(examTypes.code, seed.code));
    if (!row) return undefined;
    const { id, sourceLocale, ...source } = row;
    await this.ensureEnglish('exam_type', id, sourceLocale, source, en);
    return id;
  }

  private ensureEnglish<E extends TranslatableEntity>(
    entity: E,
    id: string,
    sourceLocale: Locale,
    source: SourceTexts<TranslatableField<E>>,
    en: FieldTexts<TranslatableField<E>>,
  ): Promise<void> {
    return saveTranslations(this.db, { entity, id, sourceLocale, source, texts: { en }, keepHuman: true });
  }

  async ensureOffer(unitId: string, examTypeId: string, capacityPerSlot: number): Promise<void> {
    await this.db.insert(unitExamOffers).values({ unitId, examTypeId, capacityPerSlot }).onConflictDoNothing();
  }

  async exampleState(id: string) {
    const [user] = await this.db
      .select({
        fullName: users.fullName,
        email: users.email,
        phone: users.phone,
        birthDate: users.birthDate,
        cpf: users.cpf,
        sex: users.sex,
        locale: users.locale,
        passwordHash: users.passwordHash,
        deactivatedAt: users.deactivatedAt,
      })
      .from(users)
      .where(eq(users.id, id));
    if (!user) return undefined;
    const roleRows = await this.db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, id));
    const [profile] = await this.db
      .select({
        specialtyId: doctorProfiles.specialtyId,
        unitId: doctorProfiles.unitId,
        registryNumber: doctorProfiles.registryNumber,
        registryUf: doctorProfiles.registryUf,
        appointmentDurationMin: doctorProfiles.appointmentDurationMin,
      })
      .from(doctorProfiles)
      .where(eq(doctorProfiles.userId, id));
    const [preferences] = await this.db
      .select({ total: count() })
      .from(emailPreferences)
      .where(eq(emailPreferences.userId, id));
    return { ...user, roles: roleRows.map(({ role }) => role).sort(), profile, preferences: preferences?.total ?? 0 };
  }

  restoreExample(spec: ExampleAccountSpec, now: Date): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.update(specialties).set({ isActive: true }).where(eq(specialties.id, spec.specialtyId));
      await tx.update(units).set({ isActive: true }).where(eq(units.id, spec.unitId));
      const account = {
        fullName: spec.fullName,
        email: spec.email,
        phone: null,
        ...spec.identity,
        locale: null,
        localeChosen: false,
        passwordHash: spec.passwordHash,
        passwordChangedAt: null,
        deactivatedAt: null,
        updatedAt: now,
      };
      await tx
        .insert(users)
        .values({ id: spec.id, ...account })
        .onConflictDoUpdate({ target: users.id, set: account });
      const [registryHolder] = await tx
        .select({ userId: doctorProfiles.userId })
        .from(doctorProfiles)
        .where(
          and(
            eq(doctorProfiles.council, spec.council),
            eq(doctorProfiles.registryUf, spec.registryUf),
            eq(doctorProfiles.registryNumber, spec.registryNumber),
            ne(doctorProfiles.userId, spec.id),
          ),
        )
        .for('update');
      const place = {
        specialtyId: spec.specialtyId,
        council: spec.council,
        unitId: spec.unitId,
        appointmentDurationMin: null,
      };
      const profile = { ...place, registryNumber: spec.registryNumber, registryUf: spec.registryUf };
      await tx.delete(doctorSpecialties).where(eq(doctorSpecialties.doctorId, spec.id));
      const saved = registryHolder
        ? await tx.update(doctorProfiles).set(place).where(eq(doctorProfiles.userId, spec.id)).returning(profileKey)
        : await tx
            .insert(doctorProfiles)
            .values({ userId: spec.id, ...profile })
            .onConflictDoUpdate({ target: doctorProfiles.userId, set: profile })
            .returning(profileKey);
      if (saved.length > 0) await insertSpecialties(tx, spec.id, spec.council, [{ specialtyId: spec.specialtyId, rqe: null }]);
      const roles = saved.length > 0 ? [...spec.roles] : spec.roles.filter((role) => role !== 'doctor');
      await tx.delete(userRoles).where(and(eq(userRoles.userId, spec.id), notInArray(userRoles.role, roles)));
      await tx
        .insert(userRoles)
        .values(roles.map((role) => ({ userId: spec.id, role, grantedAt: now })))
        .onConflictDoNothing();
      await tx.delete(sessions).where(eq(sessions.userId, spec.id));
      await tx.delete(emailPreferences).where(eq(emailPreferences.userId, spec.id));
      return registryHolder === undefined;
    });
  }

  async completeIdentity(email: string, identity: PatientIdentity): Promise<void> {
    await this.db
      .update(users)
      .set({
        sex: sql`coalesce(${users.sex}, ${identity.sex})`,
        birthDate: sql`coalesce(${users.birthDate}, ${identity.birthDate})`,
      })
      .where(and(eq(users.email, email), or(isNull(users.sex), isNull(users.birthDate))));
    try {
      await this.db
        .update(users)
        .set({ cpf: identity.cpf })
        .where(and(eq(users.email, email), isNull(users.cpf)));
    } catch (error) {
      if (!isUniqueViolation(error, 'users_cpf_key')) throw error;
    }
  }

  async userIdByEmail(email: string): Promise<string | undefined> {
    const [row] = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return row?.id;
  }

  async integrationClient(name: string) {
    const [row] = await this.db
      .select({
        id: integrationClients.id,
        revokedAt: integrationClients.revokedAt,
        createdBy: integrationClients.createdBy,
        scope: integrationClients.scope,
      })
      .from(integrationClients)
      .where(eq(integrationClients.name, name));
    return row;
  }

  grantDoctorProfile({
    userId,
    specialty,
    specialties,
    unitId,
    registryNumber,
    registryUf,
    now,
  }: DoctorProfileSeed): Promise<void> {
    return this.db.transaction(async (tx) => {
      const created = await tx
        .insert(doctorProfiles)
        .values({ userId, specialtyId: specialty.id, council: specialty.council, unitId, registryNumber, registryUf })
        .onConflictDoNothing({ target: doctorProfiles.userId })
        .returning({ userId: doctorProfiles.userId });
      if (created.length > 0) await insertSpecialties(tx, userId, specialty.council, specialties);
      await tx.insert(userRoles).values({ userId, role: 'doctor', grantedAt: now }).onConflictDoNothing();
    });
  }

  async doctor(email: string) {
    const [row] = await this.db
      .select({
        id: users.id,
        specialtyId: doctorProfiles.specialtyId,
        unitId: doctorProfiles.unitId,
        durationMin: specialties.appointmentDurationMin,
      })
      .from(users)
      .innerJoin(doctorProfiles, eq(doctorProfiles.userId, users.id))
      .innerJoin(specialties, eq(specialties.id, doctorProfiles.specialtyId))
      .where(and(eq(users.email, email), isNull(users.deactivatedAt)));
    return row;
  }

  async examOffer(unitId: string, code: string) {
    const [row] = await this.db
      .select({
        examTypeId: examTypes.id,
        durationMin: examTypes.durationMin,
        capacity: unitExamOffers.capacityPerSlot,
      })
      .from(unitExamOffers)
      .innerJoin(examTypes, eq(examTypes.id, unitExamOffers.examTypeId))
      .where(and(eq(unitExamOffers.unitId, unitId), eq(examTypes.code, code)));
    return row;
  }

  async addTimeOff(timeOff: typeof doctorTimeOff.$inferInsert): Promise<void> {
    await this.db.insert(doctorTimeOff).values(timeOff).onConflictDoNothing();
  }

  createBookings(sampleBookings: SampleBooking[]): Promise<string[]> {
    return this.db.transaction(async (tx) => {
      const examCodes: string[] = [];
      for (const sample of sampleBookings) {
        const id = await insertSampleBooking(tx, sample);
        if (id && sample.booking.publicCode) examCodes.push(sample.booking.publicCode);
      }
      return examCodes;
    });
  }

  transaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T> {
    return this.db.transaction(work);
  }

  async activeProblemId(patientId: string, icdCodeId: string): Promise<string | undefined> {
    const [row] = await this.db
      .select({ id: problems.id })
      .from(problems)
      .where(
        and(
          eq(problems.patientId, patientId),
          eq(problems.icdCodeId, icdCodeId),
          eq(problems.clinicalStatus, 'active'),
          isNull(problems.removedAt),
        ),
      );
    return row?.id;
  }

  createBooking(sample: SampleBooking): Promise<string | undefined> {
    return this.db.transaction((tx) => insertSampleBooking(tx, sample));
  }

  async appointmentAt(patientId: string, doctorId: string, startsAt: Date): Promise<string | undefined> {
    const [row] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.kind, 'appointment'),
          eq(bookings.patientId, patientId),
          eq(bookings.doctorId, doctorId),
          eq(bookings.startsAt, startsAt),
        ),
      );
    return row?.id;
  }

  async icdCodeIds(codes: readonly string[]): Promise<Map<string, string>> {
    if (codes.length === 0) return new Map();
    const rows = await this.db
      .select({ id: icdCodes.id, code: icdCodes.code })
      .from(icdCodes)
      .where(and(eq(icdCodes.codeSystem, ICD10_SYSTEM), eq(icdCodes.version, ICD10_VERSION), inArray(icdCodes.code, [...codes])));
    return new Map(rows.map(({ code, id }) => [code, id]));
  }
}
