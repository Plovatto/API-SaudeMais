import type { VisitRatingTag } from '../../database/schema/visit-ratings.js';
import type { Message } from '../../lib/messages.js';

export const reportText = {
  title: { pt: 'Relatório de agendamentos', en: 'Bookings report' },
  sheet: { pt: 'Relatório', en: 'Report' },
  subtitle: { pt: 'Administração da clínica', en: 'Clinic administration' },
  empty: { pt: 'Nenhum agendamento no período.', en: 'No bookings in the period.' },
  period: { pt: 'Período', en: 'Period' },
  generatedAt: { pt: 'Gerado em', en: 'Generated on' },
  summary: { pt: 'Resumo', en: 'Summary' },
  indicator: { pt: 'Indicador', en: 'Indicator' },
  bookings: { pt: 'Agendamentos', en: 'Bookings' },
  appointments: { pt: 'Consultas', en: 'Appointments' },
  exams: { pt: 'Exames', en: 'Exams' },
  total: { pt: 'Total', en: 'Total' },
  pending: { pt: 'A confirmar', en: 'Pending' },
  confirmed: { pt: 'Confirmados', en: 'Confirmed' },
  awaitingRecord: { pt: 'Aguardando registro', en: 'Awaiting record' },
  completed: { pt: 'Realizados', en: 'Completed' },
  noShow: { pt: 'Faltas', en: 'No-shows' },
  noShowRate: { pt: 'Taxa de faltas', en: 'No-show rate' },
  expired: { pt: 'Expirados', en: 'Expired' },
  cancelled: { pt: 'Cancelados', en: 'Cancelled' },
  lateCancellations: { pt: 'Cancelamentos tardios', en: 'Late cancellations' },
  cancelledByPatient: { pt: 'Cancelados pelo paciente', en: 'Cancelled by the patient' },
  cancelledByDoctor: { pt: 'Cancelados pelo médico', en: 'Cancelled by the doctor' },
  cancelledByAdmin: { pt: 'Cancelados por administrador', en: 'Cancelled by an administrator' },
  cancelledBySystem: { pt: 'Cancelados pelo sistema', en: 'Cancelled by the system' },
  day: { pt: 'Dia', en: 'Day' },
  weekStart: { pt: 'Início da semana', en: 'Week start' },
  perDay: { pt: 'Agendamentos por dia', en: 'Bookings per day' },
  perWeek: { pt: 'Agendamentos por semana', en: 'Bookings per week' },
  topSpecialties: { pt: 'Especialidades mais procuradas', en: 'Most requested specialties' },
  specialty: { pt: 'Especialidade', en: 'Specialty' },
  topExamTypes: { pt: 'Exames mais procurados', en: 'Most requested exams' },
  examType: { pt: 'Tipo de exame', en: 'Exam type' },
  topDoctors: { pt: 'Médicos com mais consultas', en: 'Doctors with the most appointments' },
  doctor: { pt: 'Médico', en: 'Doctor' },
  byUnit: { pt: 'Agendamentos por unidade', en: 'Bookings by unit' },
  unit: { pt: 'Unidade', en: 'Unit' },
  kind: { pt: 'Tipo', en: 'Type' },
  offered: { pt: 'Vagas', en: 'Slots' },
  booked: { pt: 'Marcadas', en: 'Booked' },
  occupancy: { pt: 'Ocupação', en: 'Occupancy' },
  operationsByDoctor: { pt: 'Ocupação e faltas por médico', en: 'Occupancy and no-shows by doctor' },
  operationsByUnit: { pt: 'Ocupação e faltas por unidade', en: 'Occupancy and no-shows by unit' },
  leadTimeByKind: { pt: 'Antecedência média por tipo', en: 'Average lead time by type' },
  averageHours: { pt: 'Média (horas)', en: 'Average (hours)' },
  satisfactionByDoctor: { pt: 'Satisfação por médico', en: 'Satisfaction by doctor' },
  satisfactionByUnit: { pt: 'Satisfação por unidade', en: 'Satisfaction by unit' },
  ratings: { pt: 'Avaliações', en: 'Ratings' },
  average: { pt: 'Média', en: 'Average' },
  topTags: { pt: 'Destaques', en: 'Highlights' },
  latestComments: { pt: 'Comentários mais recentes', en: 'Latest comments' },
  visitMonth: { pt: 'Mês do atendimento', en: 'Visit month' },
  score: { pt: 'Nota', en: 'Score' },
  comment: { pt: 'Comentário', en: 'Comment' },
} satisfies Record<string, Message>;

export const ratingTagText = {
  punctuality: { pt: 'Pontualidade', en: 'Punctuality' },
  attention: { pt: 'Atenção', en: 'Attention' },
  clarity: { pt: 'Clareza', en: 'Clarity' },
  facility: { pt: 'Estrutura', en: 'Facility' },
  booking_ease: { pt: 'Facilidade para agendar', en: 'Easy booking' },
} satisfies Record<VisitRatingTag, Message>;

export const starsLabel = (stars: number): Message => ({
  pt: stars === 1 ? '1 estrela' : `${stars} estrelas`,
  en: stars === 1 ? '1 star' : `${stars} stars`,
});

export const periodRange = (from: string, to: string): Message => ({ pt: `${from} a ${to}`, en: `${from} to ${to}` });

export const pageFooter = (page: number, pages: number): Message => ({
  pt: `Página ${page} de ${pages}`,
  en: `Page ${page} of ${pages}`,
});

export const reportFileStem = (from: string, to: string): Message => ({
  pt: `relatorio_${from}_a_${to}`,
  en: `report_${from}_to_${to}`,
});
