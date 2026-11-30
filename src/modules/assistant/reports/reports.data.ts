import type { Locale } from '../../../lib/locale.js';
import type { AdminReportsService } from '../../admin-reports/admin-reports.service.js';
import type { ReportsData } from './reports.metrics.js';
import type { Period } from './reports.periods.js';

export interface ReportsSource {
  load(period: Period, now: Date, locale: Locale): Promise<ReportsData>;
}

export function reportsSourceOf(service: Pick<AdminReportsService, 'report' | 'insights' | 'operationTotals'>): ReportsSource {
  return {
    async load(period, now, locale) {
      const [report, insights, operations] = await Promise.all([
        service.report(period, now, locale),
        service.insights(period, now, locale),
        service.operationTotals(period, now, locale),
      ]);
      return { report, insights, operations };
    },
  };
}
