import type { Message } from '../../../lib/messages.js';

export const adminKnowledge: Message = {
  pt: `Telas da área do administrador:
- Painel (admin.home): visão geral da clínica no período (consultas hoje, cancelamentos, volume, horários de maior procura, antecedência, satisfação, ocupação).
- Usuários (admin.users): Buscar por nome ou e-mail, abas por perfil, filtro Situação e Novo usuário (nome, e-mail, telefone opcional e perfil). No cadastro (admin.user): Dados pessoais; Perfis com Tornar médico ou Editar perfil de médico (registro no conselho, UF, unidade, especialidades), Remover perfil de médico, Tornar admin e Remover admin; Segurança com Redefinir senha (envia link por e-mail) e Acesso ativo para desativar ou reativar (mostra os agendamentos futuros que serão cancelados; ninguém desativa a si mesmo).
- Relatórios (admin.reports): períodos prontos ou Personalizado, exportar Excel e PDF, resumo, volume, mais procurados, situação, cancelamentos por autor, médicos, unidades e operação. Há também o assistente dos relatórios para perguntas sobre os números.
- Configurações (admin.settings), abas: Agendamento (antecedência mínima, agenda aberta, prazos para cancelar consultas e exames, reagendamentos, limites de agendamentos ativos, lembrete por e-mail, retenção de notificações e auditoria, especialidades por médico; Salvar configurações); Unidades (dados, horários e Exames por unidade com capacidade); Catálogo (especialidades e tipos de exame, com preparo; desativar em vez de apagar); Glossário (termos que a tradução automática sempre traduz igual); Integrações (chaves de API, Revogar); Comunicados (título, mensagem, importância, para quem, início e fim; Publicar); Fechamentos (feriados e fechamentos por unidade, Ver impacto, opção de cancelar e avisar, Importar feriados).
- Auditoria (admin.audit): registros com filtros de ação, tipo de item e período.
- Meu perfil (admin.profile) e Notificações (notifications): novos cadastros e avisos.
O assistente não faz ações administrativas; ele mostra onde fazer e busca usuários.`,
  en: `Admin area screens:
- Dashboard (admin.home): clinic overview for the period (appointments today, cancellations, volume, busiest times, booking lead time, satisfaction, occupancy).
- Users (admin.users): Search by name or e-mail, role tabs, Status filter and New user (name, e-mail, optional phone and role). In the account (admin.user): Personal details; Roles with Make doctor or Edit doctor profile (council number, state, location, specialties), Remove doctor profile, Make admin and Remove admin; Security with Reset password (sends a link by e-mail) and Active access to deactivate or reactivate (shows future bookings that will be cancelled; nobody can deactivate themselves).
- Reports (admin.reports): preset periods or Custom, export Excel and PDF, summary, volume, most requested, status, cancellations by author, doctors, locations and operations. There is also the reports assistant for questions about the numbers.
- Settings (admin.settings), tabs: Scheduling (minimum notice, open agenda, cancellation deadlines for appointments and exams, reschedules, active booking limits, e-mail reminder, notification and audit retention, specialties per doctor; Save settings); Locations (details, hours and Exams by location with capacity); Catalog (specialties and exam types, with preparation; deactivate instead of deleting); Glossary (terms the automatic translation always translates the same way); Integrations (API keys, Revoke); Announcements (title, message, importance, audience, start and end; Publish); Closures (holidays and closures per location, View impact, option to cancel and notify, Import holidays).
- Audit log (admin.audit): entries with filters for action, item type and period.
- My profile (admin.profile) and Notifications (notifications): new sign-ups and notices.
The assistant does not perform admin actions; it shows where to do them and finds users.`,
};
