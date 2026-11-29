import type { FieldConflict } from '../../lib/app-error.js';
import type { Message } from '../../lib/messages.js';
import { MAX_CLOSURE_DAYS } from '../../database/schema/unit-closures.js';
import type { HolidayKey } from './unit-closures.holidays.js';

export const MAX_CLOSURE_LEAD_DAYS = 730;

export const closureNotFound: Message = { pt: 'Fechamento não encontrado.', en: 'Closure not found.' };

export const closureMessages = {
  closedDay: {
    code: 'UNIT_CLOSED',
    field: 'startsAt',
    message: {
      pt: 'A unidade estará fechada neste dia. Escolha outra data.',
      en: 'The unit will be closed on this day. Choose another date.',
    },
  },
  pastStart: {
    code: 'PAST_DATE',
    field: 'startsOn',
    message: { pt: 'Escolha hoje ou uma data futura.', en: 'Choose today or a future date.' },
  },
  tooFar: {
    code: 'DATE_TOO_FAR',
    field: 'startsOn',
    message: {
      pt: `Escolha uma data em até ${MAX_CLOSURE_LEAD_DAYS} dias.`,
      en: `Choose a date within ${MAX_CLOSURE_LEAD_DAYS} days.`,
    },
  },
  unknownUnit: {
    code: 'UNIT_NOT_FOUND',
    field: 'unitIds',
    message: { pt: 'Escolha unidades cadastradas.', en: 'Choose registered units.' },
  },
  started: {
    code: 'CLOSURE_STARTED',
    field: 'id',
    message: {
      pt: 'Só é possível apagar fechamentos que ainda não começaram.',
      en: 'Only closures that have not started yet can be deleted.',
    },
  },
  notAHoliday: {
    code: 'NOT_A_HOLIDAY',
    field: 'dates',
    message: {
      pt: 'Escolha feriados nacionais de hoje em diante.',
      en: 'Choose national holidays from today on.',
    },
  },
  yearOutOfRange: {
    code: 'YEAR_OUT_OF_RANGE',
    field: 'year',
    message: { pt: 'Escolha este ano ou o próximo.', en: 'Choose this year or the next one.' },
  },
} satisfies Record<string, FieldConflict>;

export const closureRules = {
  endBeforeStart: { pt: 'O fim precisa ser no início ou depois.', en: 'The end must be on or after the start.' },
  tooLong: {
    pt: `O fechamento pode durar no máximo ${MAX_CLOSURE_DAYS} dias.`,
    en: `A closure can last at most ${MAX_CLOSURE_DAYS} days.`,
  },
  repeatedUnits: { pt: 'Não repita unidades.', en: 'Do not repeat units.' },
  repeatedDates: { pt: 'Não repita datas.', en: 'Do not repeat dates.' },
} satisfies Record<string, Message>;

export const holidayNames: Record<HolidayKey, Message> = {
  new_year: { pt: 'Confraternização Universal', en: 'New Year’s Day' },
  carnival_monday: { pt: 'Segunda-feira de Carnaval', en: 'Carnival Monday' },
  carnival_tuesday: { pt: 'Terça-feira de Carnaval', en: 'Carnival Tuesday' },
  good_friday: { pt: 'Sexta-feira Santa', en: 'Good Friday' },
  tiradentes: { pt: 'Tiradentes', en: 'Tiradentes Day' },
  labour_day: { pt: 'Dia do Trabalho', en: 'Labour Day' },
  corpus_christi: { pt: 'Corpus Christi', en: 'Corpus Christi' },
  independence_day: { pt: 'Independência do Brasil', en: 'Independence Day' },
  our_lady_aparecida: { pt: 'Nossa Senhora Aparecida', en: 'Our Lady of Aparecida' },
  all_souls_day: { pt: 'Finados', en: 'All Souls’ Day' },
  republic_day: { pt: 'Proclamação da República', en: 'Republic Day' },
  black_consciousness_day: { pt: 'Dia Nacional de Zumbi e da Consciência Negra', en: 'Black Consciousness Day' },
  christmas: { pt: 'Natal', en: 'Christmas Day' },
};
