import type { Message } from '../../../lib/messages.js';

export const doctorKnowledge: Message = {
  pt: `Telas da área do médico:
- Início (doctor.home): próxima consulta, Agenda de hoje, Pedidos a confirmar e Registros pendentes.
- Agenda (doctor.agenda): visão da semana ou lista de Consultas, Buscar paciente e filtro Situação. No detalhe da consulta: Confirmar ou Recusar pedidos; Cancelar consulta (com motivo, antes de começar e sem chegada); Paciente chegou e Desfazer chegada; Iniciar atendimento; Concluir (medidas e registro do atendimento); Não compareceu (registrar falta, só depois do horário e sem chegada). Nada é concluído sozinho: consultas que já começaram ficam em Registros pendentes.
- Registro do atendimento, ao concluir: etapas Medidas (pressão e peso), Evolução (queixa, achados e conduta são só do médico; Orientações ao paciente aparecem para o paciente), Exames (pedir exames do catálogo) e Retorno (sugerir prazo). A evolução pode ser editada até o prazo indicado.
- Documentos: no detalhe da consulta concluída ou já iniciada, Emitir documento: Receita (simples, antimicrobiano ou controle especial; antimicrobiano e controle especial só chegam ao paciente depois da assinatura digital), Atestado (dias de afastamento, CID só se o paciente autorizar) e Declaração de comparecimento (chegada e saída). Revogar pede um motivo que o paciente vê. Cada documento tem um código DOC-XXXXXX verificável.
- Horários de atendimento (doctor.availability): dias da semana com períodos, Duração de cada consulta e Salvar horários (avisa consultas fora dos novos períodos). Folgas e bloqueios: Bloquear uma data (motivo opcional e privado) e Desbloquear; bloquear não cancela consultas já marcadas. Fechamentos da unidade aparecem só para leitura.
- Histórico do paciente (doctor.patient): resumo, alergias, medicamentos, problemas, atendimentos e exames, só de pacientes atendidos ou agendados com o médico. O assistente nunca lê o prontuário; só oferece o botão.
- Meu perfil (doctor.profile): dados pessoais, segurança, avisos por e-mail e privacidade.
- Notificações (notifications): novos pedidos, reagendamentos e cancelamentos.`,
  en: `Doctor area screens:
- Home (doctor.home): next appointment, Today's agenda, Requests to confirm and Pending records.
- Agenda (doctor.agenda): week view or Appointments list, Search patient and Status filter. In the appointment details: Confirm or Decline requests; Cancel appointment (with a reason, before it starts and with no arrival); Patient arrived and Undo arrival; Start visit; Complete (measurements and visit record); No-show (only after the time and with no arrival). Nothing completes by itself: started appointments wait in Pending records.
- Visit record, when completing: steps Measurements (blood pressure and weight), Clinical note (complaint, findings and plan are doctor-only; Instructions for the patient are shown to the patient), Exams (request catalog exams) and Follow-up (suggest a deadline). The note can be edited until the deadline shown.
- Documents: in the details of a completed or started appointment, Issue a document: Prescription (simple, antimicrobial or special control; antimicrobial and special control reach the patient only after the digital signature), Medical certificate (days off, ICD only if the patient allows) and Attendance declaration (arrival and departure). Revoke asks for a reason the patient sees. Each document has a verifiable DOC-XXXXXX code.
- Office hours (doctor.availability): weekdays with time ranges, Length of each appointment and Save hours (warns about appointments outside the new ranges). Time off and blocks: Block a date (optional private reason) and Unblock; blocking does not cancel booked appointments. Location closures are read-only.
- Patient history (doctor.patient): summary, allergies, medications, problems, encounters and exams, only for patients seen or booked with the doctor. The assistant never reads the chart; it only offers the button.
- My profile (doctor.profile): personal details, security, e-mail notices and privacy.
- Notifications (notifications): new requests, reschedules and cancellations.`,
};
