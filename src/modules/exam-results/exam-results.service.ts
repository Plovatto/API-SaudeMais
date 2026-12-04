import { AppError, notFound } from '../../lib/app-error.js';
import type { Actor } from '../../lib/audit.js';
import type { Clock } from '../../lib/clock.js';
import type { Locale } from '../../lib/locale.js';
import { currentLocale } from '../../lib/locale-context.js';
import type { ObjectStorage } from '../../lib/object-storage.js';
import type { Page, Pagination } from '../../lib/pagination.js';
import { noExamReview, resultNotFound } from './exam-results.messages.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { ExamResult, ExamResultSummary } from './exam-results.model.js';
import { createImageSigner, downloadImages, type ImageSigner } from './exam-results.images.js';
import { renderResultPdf, resultFileName } from './exam-results.pdf.js';
import type { ExamResultsRepository, StoredListing } from './exam-results.repository.js';
import { localizeResults, localizeVersions } from './exam-results.texts.js';

function summaryOf({ booking, current }: Pick<ExamResult, 'booking' | 'current'>): ExamResultSummary {
  const flagged = current.items?.filter((item) => item.flag !== 'normal').map((item) => item.name) ?? [];
  return {
    bookingId: booking.id,
    examType: booking.examType,
    startsAt: booking.startsAt,
    issuedAt: current.issuedAt,
    amended: current.status === 'amended',
    summary: current.items && { items: current.items.length, outOfRange: flagged.length, flagged },
  };
}

export class ExamResultsService {
  private readonly signImages: ImageSigner;

  constructor(
    private readonly repository: ExamResultsRepository,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
    storage?: ObjectStorage,
  ) {
    this.signImages = createImageSigner(storage);
  }

  async patientResult(bookingId: string, actor: Actor, locale = currentLocale()): Promise<ExamResult> {
    const result = await this.repository.patientResult(bookingId, actor, locale);
    if (!result) throw notFound(resultNotFound);
    const [localized] = await localizeResults(this.freeText, [result], this.signImages, locale);
    if (!localized) throw notFound(resultNotFound);
    return localized;
  }

  async patientResults(pagination: Pagination, actor: Actor): Promise<Page<ExamResultSummary>> {
    const page = await this.repository.patientResults(pagination, actor, currentLocale());
    const currents = await localizeVersions(
      this.freeText,
      page.items.map(({ resultId, current }) => ({ resultId, version: current })),
      this.signImages,
      { namesOnly: true },
    );
    return {
      ...page,
      items: page.items.flatMap(({ booking }, index) => {
        const current = currents[index];
        return current ? [summaryOf({ booking, current })] : [];
      }),
    };
  }

  patientListing(patientId: string, pagination: Pagination): Promise<Page<StoredListing>> {
    return this.repository.patientListing(patientId, pagination, currentLocale());
  }

  async patientPdf(bookingId: string, actor: Actor, patientName: string, locale: Locale) {
    const result = await this.patientResult(bookingId, actor, locale);
    return {
      fileName: resultFileName(result, locale),
      pdf: await renderResultPdf(result, patientName, this.clock.now(), locale, await downloadImages(result.current.images)),
    };
  }

  async doctorResults(patientId: string, pagination: Pagination, actor: Actor): Promise<Page<ExamResult>> {
    const page = await this.repository.doctorResults(patientId, pagination, actor, this.clock.now(), currentLocale());
    if (!page) throw new AppError(403, noExamReview.code, noExamReview.message);
    return { ...page, items: await localizeResults(this.freeText, page.items, this.signImages) };
  }
}
