import type { Clock } from '../../lib/clock.js';
import { currentLocale } from '../../lib/locale-context.js';
import { civilDateIn, CLINIC_TIME_ZONE, dayRangeIn } from '../../lib/time.js';
import { translateBookingTexts, type Untranslated } from '../bookings/bookings.texts.js';
import type { FreeTextTranslator } from '../content-translations/content-translations.free-text.js';
import type { NotificationsService } from '../notifications/notifications.service.js';
import type { DoctorAppointmentPage, DoctorAppointmentsQuery, DoctorHome } from './doctor-agenda.model.js';

type DoctorAppointment = DoctorAppointmentPage['items'][number];
import type { DoctorAgendaRepository } from './doctor-agenda.repository.js';

export class DoctorAgendaService {
  constructor(
    private readonly repository: DoctorAgendaRepository,
    private readonly notifications: NotificationsService,
    private readonly freeText: FreeTextTranslator,
    private readonly clock: Clock,
  ) {}

  async page(doctorId: string, query: DoctorAppointmentsQuery): Promise<DoctorAppointmentPage> {
    const page = await this.repository.page(doctorId, query, this.clock.now(), currentLocale());
    return { ...page, items: await this.translate(page.items) };
  }

  async home(doctorId: string): Promise<DoctorHome> {
    const now = this.clock.now();
    const [{ today, pending, awaitingRecord, counts }, lastNotification] = await Promise.all([
      this.repository.home(doctorId, dayRangeIn(CLINIC_TIME_ZONE, now), now, currentLocale()),
      this.notifications.latest({ userId: doctorId, role: 'doctor' }),
    ]);
    const translated = await this.translate([...pending, ...awaitingRecord]);
    return {
      today: { date: civilDateIn(CLINIC_TIME_ZONE, now), ...today },
      pending: translated.slice(0, pending.length),
      awaitingRecord: translated.slice(pending.length),
      counts,
      lastNotification,
    };
  }

  private translate(items: readonly Untranslated<DoctorAppointment>[]): Promise<DoctorAppointment[]> {
    return translateBookingTexts(this.freeText, items);
  }
}
