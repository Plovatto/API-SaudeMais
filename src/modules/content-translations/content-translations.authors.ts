import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { bookings } from '../../database/schema/bookings.js';
import { doctorTimeOff } from '../../database/schema/doctor-schedule.js';
import { users } from '../../database/schema/users.js';
import type { Locale } from '../../lib/locale.js';

const userLocale = (userId: AnyPgColumn) =>
  sql<Locale | null>`(select ${users.locale} from ${users} where ${users.id} = ${userId})`;

export const authorLocales = {
  bookingNotes: userLocale(bookings.patientId),
  cancelReasons: sql<Locale | null>`coalesce((select canceller.locale from ${users} as canceller where canceller.id = ${bookings.cancelledBy}), ${userLocale(bookings.patientId)})`,
  timeOffReasons: userLocale(doctorTimeOff.doctorId),
} satisfies Record<string, SQL<Locale | null>>;
