import type { Locale } from '../../../lib/locale.js';
import type { AdminReportsService } from '../../admin-reports/admin-reports.service.js';
import { reportParts, type ReportPart, type ReportsData } from './reports.metrics.js';
import type { Period } from './reports.periods.js';

export interface ReportsSource {
  load(period: Period, now: Date, locale: Locale, parts: readonly ReportPart[]): Promise<ReportsData>;
}

type ReportsService = Pick<AdminReportsService, 'report' | 'insights' | 'operationTotals'>;

type Loaders = { [P in ReportPart]: (period: Period, now: Date, locale: Locale) => Promise<ReportsData[P]> };

export function onlyLoaded(loaded: Partial<ReportsData>): ReportsData {
  const read = <P extends ReportPart>(part: P): ReportsData[P] => {
    const value = loaded[part];
    if (value === undefined) throw new Error(`The ${part} report part was not loaded`);
    return value;
  };
  return {
    get report() {
      return read('report');
    },
    get insights() {
      return read('insights');
    },
    get operations() {
      return read('operations');
    },
  };
}

export function reportsSourceOf(service: ReportsService): ReportsSource {
  const loaders: Loaders = {
    report: (period, now, locale) => service.report(period, now, locale),
    insights: (period, now, locale) => service.insights(period, now, locale),
    operations: (period, now, locale) => service.operationTotals(period, now, locale),
  };
  return {
    async load(period, now, locale, parts) {
      const loaded: Partial<ReportsData> = {};
      await Promise.all(
        reportParts
          .filter((part) => parts.includes(part))
          .map(async (part) => {
            Object.assign(loaded, { [part]: await loaders[part](period, now, locale) });
          }),
      );
      return onlyLoaded(loaded);
    },
  };
}
