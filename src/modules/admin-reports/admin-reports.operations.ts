import { MAX_RATING_SCORE, visitRatingTags, type VisitRatingTag } from '../../database/schema/visit-ratings.js';
import { sum } from '../../lib/collections.js';
import type { Locale } from '../../lib/locale.js';
import { averageOf, shareOf, rateOf, TOP_TAGS, type AdminOperations } from './admin-reports.model.js';
import type { OfferedRow } from './admin-reports.repository.js';

type OperationRow = AdminOperations['doctors'][number];

interface Grouped {
  doctorId: string | null;
  unitId: string;
}

interface OutcomeRow extends Grouped {
  booked: number;
  completed: number;
  noShow: number;
  awaitingRecord: number;
  lateCancellations: number;
  total: number;
}

interface ScoreRow extends Grouped {
  score: number;
  total: number;
}

interface TagRow extends Grouped {
  tag: VisitRatingTag;
  total: number;
}

export interface OperationRows {
  offered: OfferedRow[];
  units: { id: string; name: string }[];
  outcomes: OutcomeRow[];
  scores: ScoreRow[];
  tags: TagRow[];
}

interface Tally {
  offered: number;
  booked: number;
  completed: number;
  noShow: number;
  awaitingRecord: number;
  lateCancellations: number;
  total: number;
  distribution: number[];
  tags: Map<VisitRatingTag, number>;
}

const emptyTally = (): Tally => ({
  offered: 0,
  booked: 0,
  completed: 0,
  noShow: 0,
  awaitingRecord: 0,
  lateCancellations: 0,
  total: 0,
  distribution: Array.from({ length: MAX_RATING_SCORE }, () => 0),
  tags: new Map(),
});

function tallyOf(tallies: Map<string, Tally>, key: string): Tally {
  const found = tallies.get(key);
  if (found) return found;
  const created = emptyTally();
  tallies.set(key, created);
  return created;
}

function addOutcomes(tally: Tally, { booked, completed, noShow, awaitingRecord, lateCancellations, total }: OutcomeRow) {
  tally.booked += booked;
  tally.completed += completed;
  tally.noShow += noShow;
  tally.awaitingRecord += awaitingRecord;
  tally.lateCancellations += lateCancellations;
  tally.total += total;
}

const addScore = (tally: Tally, { score, total }: ScoreRow) => {
  tally.distribution[score - 1] = (tally.distribution[score - 1] ?? 0) + total;
};

const addTag = (tally: Tally, { tag, total }: TagRow) => {
  tally.tags.set(tag, (tally.tags.get(tag) ?? 0) + total);
};

export function satisfactionOf({ distribution, tags }: Pick<Tally, 'distribution' | 'tags'>) {
  const ratings = sum(distribution);
  const points = distribution.reduce((running, total, index) => running + total * (index + 1), 0);
  return {
    average: averageOf(points, ratings),
    ratings,
    distribution,
    topTags: [...tags]
      .map(([tag, total]) => ({ tag, total }))
      .sort((a, b) => b.total - a.total || visitRatingTags.indexOf(a.tag) - visitRatingTags.indexOf(b.tag))
      .slice(0, TOP_TAGS),
  };
}

function rowOf(id: string, name: string, tally: Tally): OperationRow {
  return {
    id,
    name,
    offered: tally.offered,
    booked: tally.booked,
    occupancy: shareOf(tally.booked, tally.offered),
    completed: tally.completed,
    noShow: tally.noShow,
    noShowRate: rateOf(tally.noShow, tally.completed),
    awaitingRecord: tally.awaitingRecord,
    lateCancellations: tally.lateCancellations,
    ...satisfactionOf(tally),
  };
}

const byOccupancy = (locale: Locale) => (a: OperationRow, b: OperationRow) =>
  (b.occupancy ?? -1) - (a.occupancy ?? -1) || a.name.localeCompare(b.name, locale);

export function summarizeOperations({ offered, units, outcomes, scores, tags }: OperationRows, locale: Locale) {
  const doctors = new Map<string, Tally>();
  const places = new Map<string, Tally>();
  const overall = emptyTally();
  for (const row of offered) {
    tallyOf(doctors, row.id).offered += row.offered;
    tallyOf(places, row.unitId).offered += row.offered;
  }
  const each = <Row extends Grouped>(rows: Row[], add: (tally: Tally, row: Row) => void, all = false) => {
    for (const row of rows) {
      if (row.doctorId) add(tallyOf(doctors, row.doctorId), row);
      add(tallyOf(places, row.unitId), row);
      if (all) add(overall, row);
    }
  };
  each(outcomes, addOutcomes);
  each(scores, addScore, true);
  each(tags, addTag, true);
  const active = (tally: Tally) => tally.offered > 0 || tally.total > 0;
  const doctorNames = new Map(offered.map((row) => [row.id, row.name]));
  const unitNames = new Map(units.map((row) => [row.id, row.name]));
  const rowsOf = (tallies: Map<string, Tally>, names: Map<string, string>) =>
    [...tallies]
      .filter(([, tally]) => active(tally))
      .map(([id, tally]) => rowOf(id, names.get(id) ?? '', tally))
      .sort(byOccupancy(locale));
  return {
    doctors: rowsOf(doctors, doctorNames),
    units: rowsOf(places, unitNames),
    satisfaction: satisfactionOf(overall),
  };
}
