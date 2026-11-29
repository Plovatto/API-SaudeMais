import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { translateBookingTexts } from '../bookings/bookings.texts.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import { translateRatingComments } from '../visit-ratings/visit-ratings.texts.js';
import type { PatientBookingPage, PatientBookingsQuery, PatientHome } from './patient-bookings.model.js';
import type { PatientBookingsRepository, RatedBooking } from './patient-bookings.repository.js';

const HOME_UPCOMING = 3;

export class PatientBookingsService {
  constructor(
    private readonly repository: PatientBookingsRepository,
    private readonly notifications: NotificationsService,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  async page(patientId: string, query: PatientBookingsQuery): Promise<PatientBookingPage> {
    const page = await this.repository.page(patientId, query, this.clock.now(), currentLocale());
    return { ...page, items: await this.translate(page.items) };
  }

  private async translate(rows: RatedBooking[]) {
    const [items, comments] = await Promise.all([
      translateBookingTexts(this.freeText, rows),
      translateRatingComments(this.freeText, rows.map(({ comment, names }) => ({ ...comment, names }))),
    ]);
    return items.map((item, index) =>
      item.rating ? { ...item, rating: { ...item.rating, comment: comments[index] ?? null } } : item,
    );
  }

  async home(patientId: string): Promise<PatientHome> {
    const [upcoming, pendingRatings, lastNotification, metrics] = await Promise.all([
      this.page(patientId, { scope: 'upcoming', page: 1, pageSize: HOME_UPCOMING }),
      this.repository.toRate(patientId, this.clock.now(), currentLocale()).then((rows) => this.translate(rows)),
      this.notifications.latest({ userId: patientId, role: 'patient' }),
      this.repository.metrics(patientId),
    ]);
    return { upcoming: upcoming.items, counts: upcoming.counts, pendingRatings, lastNotification, metrics };
  }
}
