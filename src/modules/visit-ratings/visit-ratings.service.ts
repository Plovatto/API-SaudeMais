import { conflictError, notFound } from '../../lib/app-error.js';
import type { Clock } from '../../lib/clock.js';
import { detectSourceLocale } from '../content-translations/content-translations.free-text.js';
import { ratedBookingNotFound, ratingConflicts } from './visit-ratings.messages.js';
import type { RateVisitInput, VisitRating } from './visit-ratings.model.js';
import type { VisitRatingsRepository } from './visit-ratings.repository.js';

export class VisitRatingsService {
  constructor(
    private readonly repository: VisitRatingsRepository,
    private readonly clock: Clock,
  ) {}

  async rate(patientId: string, bookingId: string, { score, tags, comment }: RateVisitInput): Promise<VisitRating> {
    const now = this.clock.now();
    const text = comment || null;
    const failure = await this.repository.rate(
      patientId,
      bookingId,
      { score, tags, comment: text, commentSourceLocale: text ? await detectSourceLocale(text) : null },
      now,
    );
    if (failure === 'not_found') throw notFound(ratedBookingNotFound);
    if (failure) throw conflictError(ratingConflicts[failure]);
    return { score, tags, comment: text, createdAt: now.toISOString() };
  }
}
