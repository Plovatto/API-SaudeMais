import type { Locale } from '../../lib/locale.js';
import {
  detectSourceLocale,
  type FreeText,
  type FreeTextTranslator,
} from '../content-translations/content-translations.free-text.js';
import type { CancelReason } from './bookings.repository.js';

export interface TranslatableBooking {
  id: string;
  notes: string | null;
  cancellation: { reason: string | null } | null;
}

export interface TextLocales {
  notes: Locale | null;
  notesAuthor: Locale | null;
  cancelReason: Locale | null;
  cancelReasonAuthor: Locale | null;
}

export async function cancelReasonOf(reason: string | undefined): Promise<CancelReason | null> {
  const locale = await detectSourceLocale(reason);
  return reason && locale ? { text: reason, locale } : null;
}

export interface Untranslated<T> {
  booking: T;
  locales: TextLocales;
  names: readonly (string | null | undefined)[];
}

export type UntranslatedPage<P extends { items: unknown[] }> = Omit<P, 'items'> & {
  items: Untranslated<P['items'][number]>[];
};

export async function translateBookingTexts<T extends TranslatableBooking>(
  freeText: FreeTextTranslator,
  rows: readonly Untranslated<T>[],
): Promise<T[]> {
  const texts = rows.flatMap(({ booking, locales, names }): FreeText[] => {
    const shared = { entity: 'booking' as const, id: booking.id, protectedTerms: names };
    return [
      { ...shared, field: 'notes', text: booking.notes, sourceLocale: locales.notes, authorLocale: locales.notesAuthor },
      {
        ...shared,
        field: 'cancel_reason',
        text: booking.cancellation?.reason ?? null,
        sourceLocale: locales.cancelReason,
        authorLocale: locales.cancelReasonAuthor,
      },
    ];
  });
  const translated = await freeText.translate(texts);
  return rows.map(({ booking }, index) => {
    const notes = translated[2 * index] ?? null;
    const reason = translated[2 * index + 1] ?? null;
    return {
      ...booking,
      notes,
      cancellation: booking.cancellation && { ...booking.cancellation, reason },
    };
  });
}
