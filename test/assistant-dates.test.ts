import { describe, expect, it } from 'vitest';
import { clinicDay, instantOfLocal, localDateTime, localDay, localOf } from '@/modules/assistant/tools/dates.js';
import { searchPeriod } from '@/modules/assistant/tools/slots.js';

describe('assistant local dates', () => {
  it('converts São Paulo wall clock times to instants and back', () => {
    expect(instantOfLocal('2026-11-23T08:00').toISOString()).toBe('2026-11-23T11:00:00.000Z');
    expect(localOf('2026-11-23T11:00:00.000Z')).toBe('2026-11-23T08:00');
  });

  it('keeps late evening times on the local day', () => {
    const instant = instantOfLocal('2026-11-23T22:30');
    expect(instant.toISOString()).toBe('2026-11-24T01:30:00.000Z');
    expect(clinicDay(instant)).toBe('2026-11-23');
    expect(localOf('2026-12-31T23:59:00-03:00')).toBe('2026-12-31T23:59');
  });

  it('follows the historical daylight saving offset', () => {
    expect(instantOfLocal('2018-12-01T12:00').toISOString()).toBe('2018-12-01T14:00:00.000Z');
    expect(localOf('2018-12-01T14:00:00.000Z')).toBe('2018-12-01T12:00');
  });

  it('accepts only real local dates without offset', () => {
    expect(localDateTime.safeParse('2026-11-23T08:00').success).toBe(true);
    for (const value of ['2026-02-30T10:00', '2026-11-23T24:00', '2026-11-23T08:60', '2026-11-23T08:00Z', '2026-11-23 08:00']) {
      expect(localDateTime.safeParse(value).success).toBe(false);
    }
    expect(localDay.safeParse('2028-02-29').success).toBe(true);
    expect(localDay.safeParse('2027-02-29').success).toBe(false);
  });

  it('bounds searches from today to at most fourteen days', () => {
    const now = new Date('2026-11-21T02:30:00.000Z');
    expect(searchPeriod(now, {})).toEqual({ from: '2026-11-20', to: '2026-12-03' });
    expect(searchPeriod(now, { from: '2026-11-01', to: '2026-11-22' })).toEqual({ from: '2026-11-20', to: '2026-11-22' });
    expect(searchPeriod(now, { from: '2026-11-25', to: '2026-11-24' })).toEqual({ from: '2026-11-25', to: '2026-11-25' });
    expect(searchPeriod(now, { from: '2026-12-01', to: '2027-01-31' })).toEqual({ from: '2026-12-01', to: '2026-12-14' });
  });
});
