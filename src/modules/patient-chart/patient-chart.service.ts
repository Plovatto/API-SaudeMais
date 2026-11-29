import { AppError, invalidData } from '../../lib/app-error.js';
import { maskedCpfOrNull } from '../../lib/cpf.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilDateIn, CLINIC_TIME_ZONE } from '../../lib/time.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import { invalidCursor, noCareLink } from './patient-chart.messages.js';
import type { PatientSummary, TimelinePage, TimelineQuery } from './patient-chart.model.js';
import type { PatientChartRepository } from './patient-chart.repository.js';
import { decodeCursor, type TimelineRow } from './patient-chart.keyset.js';

const forbidden = () => new AppError(403, noCareLink.code, noCareLink.message);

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
    if (!found) throw forbidden();
    const { birthDate, cpf, ...patient } = found.patient;
    const age = ageOn(birthDate, civilDateIn(CLINIC_TIME_ZONE, now));
    return { ...found, patient: { ...patient, age, cpf: maskedCpfOrNull(cpf) } };
  }

  async timeline(patientId: string, { cursor, limit }: TimelineQuery, actor: Actor): Promise<TimelinePage> {
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && !after) throw invalidData({ cursor: invalidCursor });
    const page = await this.repository.timeline(patientId, actor, this.clock.now(), currentLocale(), after, limit);
    if (!page) throw forbidden();
    return { items: await this.translate(page.rows), nextCursor: page.nextCursor };
  }

  private async translate(rows: readonly TimelineRow[]) {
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
