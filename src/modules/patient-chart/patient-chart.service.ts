import { AppError, invalidData } from '../../lib/app-error.js';
import { maskedCpfOrNull } from '../../lib/cpf.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilDateIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { invalidCursor, noCareLink } from './patient-chart.messages.js';
import { decodeCursor, type ChartRow } from './patient-chart.keyset.js';
import type { ChartExamPage, EncounterPage, EncountersQuery, ExamsQuery, PatientSummary } from './patient-chart.model.js';
import type { ChartRead, PatientChartRepository } from './patient-chart.repository.js';

export const noCareLinkError = () => new AppError(403, noCareLink.code, noCareLink.message);

export function ageOn(birthDate: string | null, today: string): number | null {
  if (!birthDate) return null;
  const years = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return today.slice(5) < birthDate.slice(5) ? years - 1 : years;
}

export class PatientChartService {
  constructor(
    private readonly repository: PatientChartRepository,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  async summary(patientId: string, actor: Actor): Promise<PatientSummary> {
    const now = this.clock.now();
    const found = await this.repository.summary(patientId, actor, now);
    if (!found) throw noCareLinkError();
    const { birthDate, cpf, ...patient } = found.patient;
    const age = ageOn(birthDate, civilDateIn(CLINIC_TIME_ZONE, now));
    return { ...found, patient: { ...patient, age, cpf: maskedCpfOrNull(cpf) } };
  }

  async encounters(patientId: string, { cursor, limit, filter }: EncountersQuery, actor: Actor): Promise<EncounterPage> {
    const page = await this.repository.encounters(patientId, actor, this.readOf(cursor, limit), filter);
    if (!page) throw noCareLinkError();
    return { items: await this.translate(page.rows), nextCursor: page.nextCursor };
  }

  async exams(patientId: string, { cursor, limit, status }: ExamsQuery, actor: Actor): Promise<ChartExamPage> {
    const page = await this.repository.exams(patientId, actor, this.readOf(cursor, limit), status);
    if (!page) throw noCareLinkError();
    return { items: await this.translate(page.rows), nextCursor: page.nextCursor };
  }

  private readOf(cursor: string | undefined, limit: number): ChartRead {
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && !after) throw invalidData({ cursor: invalidCursor });
    return { now: this.clock.now(), locale: currentLocale(), after, limit };
  }

  private async translate<E>(rows: readonly ChartRow<E>[]): Promise<E[]> {
    const translated = await this.freeText.translate(rows.flatMap((row) => row.texts?.sources ?? []));
    let offset = 0;
    return rows.map(({ entry, texts }) => {
      if (!texts) return entry;
      const slice = translated.slice(offset, offset + texts.sources.length);
      offset += texts.sources.length;
      return texts.apply(slice);
    });
  }
}
