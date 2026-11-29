import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { translateBookingTexts } from '../bookings/bookings.texts.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { PatientBookingPage, PatientBookingsQuery, PatientHome } from './patient-bookings.model.js';
import type { PatientBookingsRepository } from './patient-bookings.repository.js';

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
    return { ...page, items: await translateBookingTexts(this.freeText, page.items) };
  }

  async home(patientId: string): Promise<PatientHome> {
    const [upcoming, lastNotification, metrics] = await Promise.all([
      this.page(patientId, { scope: 'upcoming', page: 1, pageSize: HOME_UPCOMING }),
      this.notifications.latest({ userId: patientId, role: 'patient' }),
      this.repository.metrics(patientId),
    ]);
    return { upcoming: upcoming.items, counts: upcoming.counts, lastNotification, metrics };
  }
}
