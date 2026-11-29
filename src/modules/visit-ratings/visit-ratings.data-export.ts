import { asc, eq } from 'drizzle-orm';
import { bookings } from '../../database/schema/bookings.js';
import { visitRatings } from '../../database/schema/visit-ratings.js';
import type { DataExportSection } from '../../lib/data-export.js';
import { ratingColumns } from './visit-ratings.repository.js';

export const visitRatingsDataExport: DataExportSection = {
  key: 'visitRatings',
  collect: (tx, { userId }) =>
    tx
      .select({ bookingId: visitRatings.bookingId, publicCode: bookings.publicCode, ...ratingColumns })
      .from(visitRatings)
      .innerJoin(bookings, eq(bookings.id, visitRatings.bookingId))
      .where(eq(bookings.patientId, userId))
      .orderBy(asc(visitRatings.createdAt), asc(visitRatings.bookingId)),
};
