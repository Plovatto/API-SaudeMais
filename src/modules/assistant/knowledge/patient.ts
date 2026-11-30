import type { Message } from '../../../lib/messages.js';

export const patientKnowledge: Message = {
  pt: `Telas da área do paciente:
- Início (patient.home): próximo compromisso, atalhos Agendar consulta e Agendar exame, pressão e peso registrados pelos médicos, resultados recentes e cuidados pendentes (exames pedidos e retornos sugeridos, com Agendar exame e Agendar retorno).
- Meus agendamentos (patient.bookings): abas Próximos e Histórico, botão Filtrar (tipo e status). Ao tocar num agendamento abre Detalhes do agendamento com Confirmar presença, Cancelar, Reagendar (mostra quantos reagendamentos restam) e Ver resultado, cada um só quando permitido. Cancelar dentro do prazo mínimo fica como Cancelamento tardio; depois que começa não dá para cancelar. Consultas realizadas mostram a seção Documentos e o cartão Como foi seu atendimento? (Avaliar, até a data indicada).
- Agendar consulta (patient.new-appointment): escolher Especialidade e Tipo de consulta, depois o Médico e um horário livre; observação opcional. Fica pendente até o médico confirmar.
- Agendar exame (patient.new-exam): escolher Exame, Unidade (só as que oferecem) e horário; ler o Preparo. O exame já fica confirmado e tem um código para apresentar na unidade.
- Reagendar: só muda data e horário; consulta reagendada volta a aguardar o médico, exame continua confirmado. Para trocar médico, tipo ou exame, cancele e agende de novo.
- Resultado do exame (patient.exam-result): itens com Referência e Indicador e Baixar laudo em PDF; versões corrigidas aparecem como Retificado. Só o médico interpreta o resultado.
- Minha saúde (menu Minha saúde): alergias e medicamentos em uso (o paciente pode informar; ficam como Relato do paciente até o médico confirmar) e problemas de saúde confirmados pelos médicos.
- Documentos (receita, atestado, declaração de comparecimento): na seção Documentos do agendamento, com Baixar em PDF. Receita especial só libera depois da assinatura digital. Qualquer pessoa confere a autenticidade na página pública Verificar documento com o código DOC-XXXXXX.
- Meu perfil (patient.profile): abas Dados pessoais (Editar perfil; o e-mail de acesso não muda), Segurança (Alterar senha, Sessões ativas), Preferências (Avisos por e-mail por assunto, aparência) e Privacidade (Baixar meus dados, Termos e privacidade, Excluir conta). Senha, sessões, exportar dados e excluir conta são feitos só pelo próprio usuário nessa tela.
- Notificações (notifications): avisos de confirmação, cancelamento, resultado disponível, documentos e pedidos do médico; Marcar todas como lidas.
- O lembrete por e-mail traz um link Confirmar presença ou Não vou poder ir.`,
  en: `Patient area screens:
- Home (patient.home): next appointment, shortcuts Book appointment and Book exam, blood pressure and weight recorded by doctors, recent results and pending care (exams requested and follow-ups suggested, with Book exam and Book follow-up).
- My bookings (patient.bookings): tabs Upcoming and History, Filter button (type and status). Tapping a booking opens Booking details with Confirm attendance, Cancel, Reschedule (shows reschedules left) and View result, each only when allowed. Cancelling inside the minimum deadline is recorded as Late cancellation; once it starts it cannot be cancelled. Completed appointments show the Documents section and the card How was your visit? (Rate, until the date shown).
- Book appointment (patient.new-appointment): choose Specialty and Visit type, then the Doctor and a free time; notes are optional. It stays pending until the doctor confirms.
- Book exam (patient.new-exam): choose Exam, Location (only those offering it) and time; read the Preparation. The exam is confirmed at once and has a code to show at the location.
- Reschedule: only changes date and time; a rescheduled appointment waits for the doctor again, an exam stays confirmed. To change doctor, type or exam, cancel and book again.
- Exam result (patient.exam-result): items with Reference and Indicator and Download PDF report; corrected versions show as Amended. Only the doctor interprets results.
- My health (My health menu): allergies and medications in use (the patient can report them; they show as Reported by patient until a doctor confirms) and health problems confirmed by doctors.
- Documents (prescription, medical certificate, attendance declaration): in the booking Documents section, with Download as PDF. Special prescriptions are released only after the digital signature. Anyone can check authenticity on the public Verify a document page with the DOC-XXXXXX code.
- My profile (patient.profile): tabs Personal details (Edit profile; the sign-in e-mail cannot change), Security (Change password, Active sessions), Preferences (Email notices per topic, appearance) and Privacy (Download my data, Terms and privacy, Delete account). Password, sessions, data export and account deletion are done only by the user on that screen.
- Notifications (notifications): notices about confirmations, cancellations, results available, documents and doctor requests; Mark all as read.
- The e-mail reminder has a link Confirm attendance or I can't go.`,
};
