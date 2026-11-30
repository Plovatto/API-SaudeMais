import type { AdminUserService } from '../../admin-users/admin-users.service.js';
import type { AppointmentsService } from '../../appointments/appointments.service.js';
import type { AttendanceService } from '../../attendance/attendance.service.js';
import type { CatalogService } from '../../catalog/catalog.service.js';
import type { ClinicalDocumentsService } from '../../clinical-documents/clinical-documents.service.js';
import type { DoctorAgendaService } from '../../doctor-agenda/doctor-agenda.service.js';
import type { DoctorScheduleService } from '../../doctor-schedule/doctor-schedule.service.js';
import type { DoctorsService } from '../../doctors/doctors.service.js';
import type { ExamBookingsService } from '../../exam-bookings/exam-bookings.service.js';
import type { ExamResultsService } from '../../exam-results/exam-results.service.js';
import type { NotificationsService } from '../../notifications/notifications.service.js';
import type { PatientBookingsService } from '../../patient-bookings/patient-bookings.service.js';

export interface HelpServices {
  notifications: NotificationsService;
  patientBookings: PatientBookingsService;
  catalog: CatalogService;
  doctors: DoctorsService;
  appointments: AppointmentsService;
  examBookings: ExamBookingsService;
  attendance: AttendanceService;
  examResults: ExamResultsService;
  clinicalDocuments: ClinicalDocumentsService;
  doctorAgenda: DoctorAgendaService;
  doctorSchedule: DoctorScheduleService;
  adminUsers: AdminUserService;
}
