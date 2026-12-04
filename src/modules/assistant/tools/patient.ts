import { z } from 'zod';
import { bookingKinds, type BookingKind } from '../../../database/schema/bookings.js';
import { translate } from '../../../lib/messages.js';
import type { ClinicalDocument } from '../../clinical-documents/clinical-documents.model.js';
import { documentKindNames, prescriptionTitles } from '../../clinical-documents/clinical-documents.messages.js';
import type { AssistantTool, ToolRegistry } from '../assistant.tools.js';
import { untrusted } from '../assistant.untrusted.js';
import { bookingItem, bookingSummary, doctorById, examOffer } from './bookings.js';
import { buttonsCard, downloadButton, listCard, navigateButton, present } from './cards.js';
import { displayOf, localOf } from './dates.js';
import type { HelpServices } from './deps.js';
import { searchPeriod, slotArgs, slotsCard, timesByDay, type Shift } from './slots.js';
import { emptyTexts, itemTexts, listTitles, slotPrompts } from './texts.js';

const PATIENT = ['patient'] as const;
const HELP = ['help'] as const;
const LISTED = 10;
const PREPARATION_CHARS = 300;
const SLOT_CARD_NOTE =
  'Shows the first free times as buttons the user taps to pick one; do not repeat the times in your answer, ask the user to pick one.';

interface SlotQuery {
  from?: string | undefined;
  to?: string | undefined;
  shift?: Shift | undefined;
  rescheduling?: string | undefined;
}

const documentTitle = (document: ClinicalDocument) =>
  document.kind === 'prescription' ? prescriptionTitles[document.content.type] : documentKindNames[document.kind];

const awaitingSignature = (document: ClinicalDocument) =>
  document.kind === 'prescription' && document.content.items.length === 0;

type Services = Pick<
  HelpServices,
  'patientBookings' | 'catalog' | 'doctors' | 'examBookings' | 'examResults' | 'clinicalDocuments'
>;

export function registerPatientTools(registry: ToolRegistry, services: Services): void {
  const { patientBookings, catalog, doctors, examBookings, examResults, clinicalDocuments } = services;

  const listBookings: AssistantTool<{ scope: 'upcoming' | 'past'; kind?: BookingKind | undefined }> = {
    name: 'list_bookings',
    description:
      'List the patient bookings: upcoming (pending and confirmed, soonest first) or past (most recent first), with what can be done with each.',
    args: z.object({ scope: z.enum(['upcoming', 'past']), kind: z.enum(bookingKinds).optional() }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ scope, kind }, { userId, locale }) => {
      const page = await patientBookings.page(userId, { scope, page: 1, pageSize: LISTED, ...(kind && { kind }) });
      return {
        response: { total: page.total, items: page.items.map(bookingSummary) },
        cards: [
          listCard(listTitles[scope], emptyTexts.bookings, page.items.map((item) => bookingItem(item, locale)), locale),
          buttonsCard([navigateButton('patient.bookings', locale)]),
        ],
      };
    },
  };

  const listSpecialties: AssistantTool<Record<string, never>> = {
    name: 'list_specialties',
    description: 'List the specialties patients can book.',
    args: z.object({}),
    roles: PATIENT,
    modes: HELP,
    run: async () => ({
      response: { items: (await catalog.activeSpecialties()).map(({ id, name }) => ({ id, name })) },
    }),
  };

  const findDoctors: AssistantTool<{ specialtyId?: string | undefined; name?: string | undefined }> = {
    name: 'find_doctors',
    description: 'Find doctors, optionally by specialty id (from list_specialties) or part of the name.',
    args: z.object({ specialtyId: z.uuid().optional(), name: z.string().trim().min(2).max(80).optional() }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ specialtyId, name }, { userId }) => {
      const page = await doctors.page(
        {
          page: 1,
          pageSize: LISTED,
          ...(specialtyId && { specialtyId }),
          ...(name && { search: name }),
        },
        userId,
      );
      return {
        response: {
          total: page.total,
          items: page.items.map(({ id, fullName, specialties, unit, seenBefore }) => ({
            id,
            name: untrusted(fullName),
            specialties: specialties.map((specialty) => ({ id: specialty.id, name: specialty.name })),
            unit: unit.name,
            seenBefore,
          })),
        },
      };
    },
  };

  const doctorAvailability: AssistantTool<SlotQuery & { doctorId: string }> = {
    name: 'doctor_availability',
    description: `Free appointment times of a doctor, by day, in São Paulo time. ${SLOT_CARD_NOTE}`,
    args: z.object({ doctorId: z.uuid(), ...slotArgs }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ doctorId, shift, rescheduling, ...period }, { userId, now, locale }) => {
      const doctor = await doctorById(services, doctorId, userId);
      if (!doctor) return { response: { error: 'doctor_not_found' } };
      const searched = searchPeriod(now, period);
      const query = { ...searched, ...(rescheduling && { rescheduling }) };
      const free = timesByDay((await doctors.availability(doctorId, query, { user: { id: userId } })).days, shift);
      const promptOf = (day: string, time: string) =>
        rescheduling ? slotPrompts.reschedule(day, time) : slotPrompts.appointment(doctor.fullName, day, time);
      return {
        response: { period: searched, days: free },
        cards: [slotsCard(free, doctor.fullName, promptOf, locale)],
      };
    },
  };

  const listExamTypes: AssistantTool<Record<string, never>> = {
    name: 'list_exam_types',
    description: 'List the exams patients can book, with their preparation notes.',
    args: z.object({}),
    roles: PATIENT,
    modes: HELP,
    run: async () => ({
      response: {
        items: (await catalog.activeExamTypes()).map(({ id, name, kind, preparationNotes }) =>
          present({ id, name, kind, preparation: preparationNotes?.slice(0, PREPARATION_CHARS) || undefined }),
        ),
      },
    }),
  };

  const listExamUnits: AssistantTool<{ examTypeId: string }> = {
    name: 'list_exam_units',
    description: 'List the locations that offer an exam.',
    args: z.object({ examTypeId: z.uuid() }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ examTypeId }) => ({
      response: {
        items: (await catalog.activeUnits(examTypeId)).map(({ id, name, address }) => ({ id, name, address })),
      },
    }),
  };

  const examAvailability: AssistantTool<SlotQuery & { examTypeId: string; unitId: string }> = {
    name: 'exam_availability',
    description: `Free exam times at a location, by day, in São Paulo time. ${SLOT_CARD_NOTE}`,
    args: z.object({ examTypeId: z.uuid(), unitId: z.uuid(), ...slotArgs }),
    roles: PATIENT,
    modes: HELP,
    run: async ({ examTypeId, unitId, shift, rescheduling, ...period }, { userId, now, locale }) => {
      const offer = await examOffer(services, examTypeId, unitId);
      if (!offer) return { response: { error: 'exam_not_offered_here' } };
      const { examType, unit } = offer;
      const searched = searchPeriod(now, period);
      const query = { examTypeId, unitId, ...searched, ...(rescheduling && { rescheduling }) };
      const free = timesByDay((await examBookings.availability(query, userId)).days, shift);
      const promptOf = (day: string, time: string) =>
        rescheduling ? slotPrompts.reschedule(day, time) : slotPrompts.exam(examType.name, unit.name, day, time);
      return {
        response: { period: searched, days: free },
        cards: [slotsCard(free, examType.name, promptOf, locale)],
      };
    },
  };

  const listExamResults: AssistantTool<Record<string, never>> = {
    name: 'list_exam_results',
    description:
      'List the patient exam results that are available (exam name and dates only). The content is never shown here: offer the buttons.',
    args: z.object({}),
    roles: PATIENT,
    modes: HELP,
    run: async (_args, { userId, locale }) => {
      const page = await examResults.patientListing(userId, { page: 1, pageSize: LISTED });
      return {
        response: {
          total: page.total,
          items: page.items.map(({ bookingId, examType, startsAt, issuedAt, amended }) => ({
            bookingId,
            exam: examType.name,
            examDate: localOf(startsAt),
            issuedAt: localOf(issuedAt),
            amended,
          })),
        },
        cards: [
          listCard(
            listTitles.results,
            emptyTexts.results,
            page.items.map(({ bookingId, examType, issuedAt, amended }) => ({
              id: bookingId,
              title: examType.name,
              subtitle: displayOf(issuedAt, locale),
              ...(amended && { badge: { label: translate(itemTexts.amended, locale), tone: 'info' as const } }),
              buttons: [
                navigateButton('patient.exam-result', locale, bookingId),
                downloadButton(itemTexts.downloadPdf, 'exam-result', bookingId, locale),
              ],
            })),
            locale,
          ),
        ],
      };
    },
  };

  const listDocuments: AssistantTool<Record<string, never>> = {
    name: 'list_documents',
    description:
      'List the prescriptions, medical certificates and attendance declarations issued to the patient (type, date and doctor only), with download buttons.',
    args: z.object({}),
    roles: PATIENT,
    modes: HELP,
    run: async (_args, { userId, locale }) => {
      const page = await clinicalDocuments.patientDocuments(userId, { page: 1, pageSize: LISTED });
      return {
        response: {
          total: page.total,
          items: page.items.map((document) =>
            present({
              id: document.id,
              type: translate(documentTitle(document), locale),
              issuedAt: localOf(document.issuedAt),
              doctor: untrusted(document.doctor.fullName),
              revoked: document.revokedAt !== null || undefined,
              awaitingSignature: awaitingSignature(document) || undefined,
            }),
          ),
        },
        cards: [
          listCard(
            listTitles.documents,
            emptyTexts.documents,
            page.items.map((document) => {
              const pending = awaitingSignature(document);
              const badge = document.revokedAt ? itemTexts.revoked : pending ? itemTexts.awaitingSignature : null;
              return {
                id: document.id,
                title: translate(documentTitle(document), locale),
                subtitle: displayOf(document.issuedAt, locale),
                meta: document.doctor.fullName,
                ...(badge && {
                  badge: { label: translate(badge, locale), tone: document.revokedAt ? ('error' as const) : ('warning' as const) },
                }),
                ...(!pending && {
                  buttons: [downloadButton(itemTexts.downloadPdf, 'clinical-document', document.id, locale)],
                }),
              };
            }),
            locale,
          ),
        ],
      };
    },
  };

  registry
    .register(listBookings)
    .register(listSpecialties)
    .register(findDoctors)
    .register(doctorAvailability)
    .register(listExamTypes)
    .register(listExamUnits)
    .register(examAvailability)
    .register(listExamResults)
    .register(listDocuments);
}
