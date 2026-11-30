import type { Message } from '../../../lib/messages.js';

export const metricLabels = {
  appointments_total: { pt: 'Consultas', en: 'Appointments' },
  appointments_completed: { pt: 'Consultas realizadas', en: 'Completed appointments' },
  appointments_cancelled: { pt: 'Consultas canceladas', en: 'Cancelled appointments' },
  cancellation_rate: { pt: 'Taxa de cancelamento', en: 'Cancellation rate' },
  no_show_rate: { pt: 'Taxa de faltas', en: 'No-show rate' },
  exams_total: { pt: 'Exames', en: 'Exams' },
  exams_completed: { pt: 'Exames realizados', en: 'Completed exams' },
  bookings_total: { pt: 'Agendamentos', en: 'Bookings' },
  bookings_completed: { pt: 'Agendamentos realizados', en: 'Completed bookings' },
  bookings_cancelled: { pt: 'Agendamentos cancelados', en: 'Cancelled bookings' },
  new_accounts: { pt: 'Contas novas', en: 'New accounts' },
  average_rating: { pt: 'Nota média', en: 'Average rating' },
  rating_count: { pt: 'Avaliações', en: 'Ratings' },
  grid_occupancy: { pt: 'Ocupação da grade', en: 'Schedule occupancy' },
  median_lead_time: { pt: 'Antecedência mediana', en: 'Median lead time' },
  reschedules: { pt: 'Remarcações', en: 'Reschedules' },
} satisfies Record<string, Message>;

export const reportsAssistantText = {
  applyPeriod: { pt: 'Aplicar na página', en: 'Apply to the page' },
  value: { pt: 'Valor', en: 'Value' },
  previous: { pt: 'Anterior', en: 'Previous' },
  change: { pt: 'Variação', en: 'Change' },
  changePercent: { pt: 'Variação %', en: 'Change %' },
  weekday: { pt: 'Dia da semana', en: 'Weekday' },
  hour: { pt: 'Horário', en: 'Time' },
  bookings: { pt: 'Agendamentos', en: 'Bookings' },
  share: { pt: 'Participação', en: 'Share' },
  peakDemand: { pt: 'Horários de maior procura', en: 'Busiest times' },
  by: { pt: 'por', en: 'by' },
  versus: { pt: 'vs', en: 'vs' },
  top: { pt: 'Maiores', en: 'Highest' },
  bottom: { pt: 'Menores', en: 'Lowest' },
  topOnly: { pt: 'só os {count} com mais agendamentos', en: 'top {count} by bookings only' },
} satisfies Record<string, Message>;

export const reportsStarters: readonly Message[] = [
  { pt: 'O que mudou neste período?', en: 'What changed in this period?' },
  { pt: 'Compare as consultas deste mês com o mês passado', en: 'Compare this month’s appointments with last month' },
  { pt: 'Quais médicos têm mais faltas?', en: 'Which doctors have the most no-shows?' },
];

export const summaryFallback = {
  text: {
    pt: '{label}: {value} ({change}) contra {previous} no período anterior.',
    en: '{label}: {value} ({change}) against {previous} in the previous period.',
  },
  steady: {
    pt: '{label}: {value}, sem mudança relevante contra {previous} no período anterior.',
    en: '{label}: {value}, no relevant change against {previous} in the previous period.',
  },
} satisfies Record<string, Message>;

export const summaryLead = {
  pt: 'O que mudou de {period} em relação ao período anterior:',
  en: 'What changed from {period} against the previous period:',
} satisfies Message;

export const drillDownTexts = {
  by: {
    specialty: { pt: '{label} por especialidade', en: '{label} by specialty' },
    exam_type: { pt: '{label} por tipo de exame', en: '{label} by exam type' },
    unit: { pt: '{label} por unidade', en: '{label} by location' },
    doctor: { pt: '{label} por médico', en: '{label} by doctor' },
    day: { pt: '{label} por dia', en: '{label} by day' },
    week: { pt: '{label} por semana', en: '{label} by week' },
  },
  lastYear: { pt: 'Compare {label} com o mesmo período do ano passado', en: 'Compare {label} with the same period last year' },
} satisfies Record<string, Message | Record<string, Message>>;

export const summaryErrors = {
  futurePeriod: {
    pt: 'Escolha um período que termine até hoje.',
    en: 'Choose a period that ends today at the latest.',
  },
} satisfies Record<string, Message>;
