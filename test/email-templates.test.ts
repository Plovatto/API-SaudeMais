import { describe, expect, it } from 'vitest';
import type { Locale } from '@/lib/locale.js';
import { runWithLocale } from '@/lib/locale-context.js';
import { clinicDateTime } from '@/lib/time.js';
import { composeMail } from '@/mail/compose.js';
import { topicOf } from '@/modules/email-notifications/email-notifications.model.js';
import { noticeEmail, reminderEmail } from '@/modules/email-notifications/email-notifications.templates.js';
import { welcomeEmail } from '@/modules/password-reset/password-reset.mail.js';

const APP = 'https://app.saudemais.test';
const recipient = { userId: 'u1', email: 'dra@email.com', fullName: 'Helena <b>Prado</b>', locale: null as Locale | null };

describe('composeMail', () => {
  it('escapes every piece of text that goes into the html', () => {
    const mail = composeMail({
      to: 'a@email.com',
      locale: 'pt',
      subject: 'Assunto',
      paragraphs: ['Olá, <script>alert(1)</script> & "amigos"'],
      link: { href: `${APP}/x?a=1&b="2"`, label: 'Abrir <link>' },
      footer: "Rua D'Ávila & Cia",
    });

    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&#60;script&#62;');
    expect(mail.html).toContain('href="https://app.saudemais.test/x?a=1&#38;b=&#34;2&#34;"');
    expect(mail.html).toContain('Rua D&#39;Ávila &#38; Cia');
    expect(mail.text).toContain('Olá, <script>alert(1)</script> & "amigos"');
  });
});

describe('mail layout', () => {
  const mail = composeMail({
    to: 'a@email.com',
    locale: 'pt',
    subject: 'Assunto',
    heading: 'Título <do> e-mail',
    paragraphs: ['Primeiro parágrafo.', 'Segundo parágrafo.'],
    link: { href: `${APP}/entrar`, label: 'Entrar agora' },
    footer: 'Rodapé do aviso.',
  });

  it('wraps every message in the same branded layout', () => {
    expect(mail.html).toContain('<!doctype html>');
    expect(mail.html).toContain('lang="pt-BR"');
    expect(mail.html).toContain('Saúde+');
    expect(mail.html).toContain('Sua saúde, seus horários, em um só lugar.');
    expect(mail.html).toContain('Rodapé do aviso.');
  });

  it('puts the heading, the paragraphs and the button in order', () => {
    const order = ['Título &#60;do&#62; e-mail', 'Primeiro parágrafo.', 'Segundo parágrafo.', 'Entrar agora'].map((part) =>
      mail.html.indexOf(part, mail.html.indexOf('<h1')),
    );
    expect(order.every((position) => position > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('shows the brand logo and links the legal pages of the app the link points to', () => {
    expect(mail.attachments).toHaveLength(1);
    const logo = mail.attachments?.[0];
    expect(logo?.filename).toBe('email-logo.png');
    expect(logo?.content.subarray(0, 8)).toEqual(Buffer.from('89504e470d0a1a0a', 'hex'));
    expect(mail.html).toContain(`src="cid:${logo?.cid}"`);
    expect(mail.html).toContain(`href="${APP}/privacidade"`);
    expect(mail.html).toContain(`href="${APP}/termos"`);
    expect(mail.html).toContain('Esta é uma mensagem automática.');
  });

  it('leaves out the legal links when the link has no web address', () => {
    const plain = composeMail({
      to: 'a@email.com',
      locale: 'pt',
      subject: 'Assunto',
      paragraphs: ['Texto.'],
      link: { href: 'mailto:a@email.com', label: 'Escrever' },
    });

    expect(plain.html).not.toContain('/privacidade');
  });

  it('keeps a plain text version with the heading and the link', () => {
    expect(mail.text).toBe(
      ['Título <do> e-mail', 'Primeiro parágrafo.', 'Segundo parágrafo.', `Entrar agora: ${APP}/entrar`, 'Rodapé do aviso.'].join('\n\n'),
    );
  });
});

describe('notification topics', () => {
  it('picks the topic from the notice and from who receives it', () => {
    expect(topicOf('appointment_cancelled', 'patient')).toBe('booking_decision');
    expect(topicOf('appointment_cancelled', 'doctor')).toBe('appointment_cancellation');
    expect(topicOf('appointment_requested', 'patient')).toBeUndefined();
    expect(topicOf('user_registered', 'admin')).toBe('user_registration');
  });

  it('sends a doctor the agenda link and doctor wording for a cancelled booking', () => {
    const mail = noticeEmail(
      'appointment_cancelled',
      { startsAt: '2026-11-23T13:00:00.000Z', cancelledByRole: 'admin' },
      'b1',
      'doctor',
      recipient,
      APP,
    );

    expect(mail.text).toContain('O agendamento de 23/11/2026, 10:00 foi cancelado pela administração.');
    expect(mail.text).not.toContain('Você pode agendar');
    expect(mail.text).toContain(`${APP}/medico/agenda`);
    expect(mail.text).toContain(`${APP}/medico/perfil`);
    expect(mail.html).toContain('Olá, Helena.');
  });

  it('sends the care plan notices to the patient home in the recipient language', () => {
    const visit = { startsAt: '2026-11-23T13:00:00.000Z' };
    const exams = noticeEmail('exam_requested', { ...visit, count: 2 }, 'b1', 'patient', recipient, APP);
    const one = noticeEmail('exam_requested', { ...visit, count: 1 }, 'b1', 'patient', recipient, APP);
    const followUp = noticeEmail(
      'follow_up_suggested',
      { ...visit, dueOn: '2026-12-23' },
      'b1',
      'patient',
      { ...recipient, locale: 'en' },
      APP,
    );

    expect(topicOf('exam_requested', 'patient')).toBe('care_plan');
    expect(topicOf('follow_up_suggested', 'patient')).toBe('care_plan');
    expect(exams.text).toContain('Na consulta de 23/11/2026, 10:00, o médico pediu 2 exames. Agende quando puder.');
    expect(exams.text).toContain(`Ver os cuidados pendentes: ${APP}/paciente`);
    expect(one.text).toContain('o médico pediu um exame.');
    expect(followUp.subject).toBe('Follow-up suggested by your doctor · Saúde+');
    expect(followUp.text).toContain('the doctor suggested a follow-up by 12/23/2026.');
  });
});

describe('mail language', () => {
  const english = { ...recipient, locale: 'en' as const };
  const cancelled = { startsAt: '2026-11-23T13:00:00.000Z', cancelledByRole: 'admin' };

  it('writes the layout in the language of the message', () => {
    const mail = composeMail({
      to: 'a@email.com',
      locale: 'en',
      subject: 'Subject',
      paragraphs: ['Text.'],
      link: { href: `${APP}/entrar`, label: 'Sign in' },
    });

    expect(mail.html).toContain('lang="en"');
    expect(mail.html).toContain('Your health, your schedule, all in one place.');
    expect(mail.html).toContain('Button not working? Copy the link below.');
    expect(mail.html).toContain('Privacy policy</a>');
    expect(mail.html).toContain('This is an automated message.');
    expect(mail.html).not.toContain('Sua saúde');
  });

  it('writes a notice in the language the recipient chose, with its date format', () => {
    const mail = noticeEmail('appointment_cancelled', cancelled, 'b1', 'patient', english, APP);

    expect(mail.subject).toBe('Booking cancelled · Saúde+');
    expect(mail.text).toContain('Hello, Helena.');
    expect(mail.text).toContain(
      'The booking on 11/23/2026, 10:00 AM was cancelled by the administration. You can book another time whenever you like.',
    );
    expect(mail.text).toContain(`See the bookings: ${APP}/paciente/agendamentos`);
    expect(mail.text).toContain(`turn it off at ${APP}/paciente/perfil.`);
  });

  it('writes a notice in portuguese when the recipient chose no language, whatever the language of the request', () => {
    const during = runWithLocale('en', () => noticeEmail('appointment_cancelled', cancelled, 'b1', 'doctor', recipient, APP));

    expect(during.subject).toBe('Agendamento cancelado · Saúde+');
    expect(during.html).toContain('lang="pt-BR"');
  });


  it('writes a reminder in the language the patient chose, keeping names and places as stored', () => {
    const reminder = {
      ...english,
      bookingId: 'b1',
      kind: 'appointment' as const,
      startsAt: new Date('2026-11-23T13:00:00.000Z'),
      unitName: 'Unidade Centro',
      unitAddress: 'Rua das Flores, 100',
      doctorName: 'Dra. Ana Ferreira',
      attendanceToken: 'tok',
    };

    const mail = reminderEmail(reminder, APP);
    const exam = reminderEmail({ ...reminder, kind: 'exam', locale: 'pt' }, APP);

    expect(mail.subject).toBe('Your appointment reminder · Saúde+');
    expect(mail.text).toContain(
      'Reminder: your appointment with Dra. Ana Ferreira is on Monday, November 23 at 10:00 AM, at Unidade Centro (Rua das Flores, 100).',
    );
    expect(mail.text).toContain('Arrive 15 minutes early and bring a photo ID.');
    expect(exam.subject).toBe('Lembrete do seu exame · Saúde+');
    expect(exam.text).toContain('Lembrete: seu exame é segunda-feira, 23 de novembro às 10:00, na Unidade Centro');
    expect(mail.text).toContain(`Confirm attendance: ${APP}/presenca#token=tok`);
    expect(mail.text).toContain(`I can’t go: ${APP}/presenca#token=tok&action=cancel`);
    expect(exam.html).toContain('Confirmar presença');
    expect(exam.html).toContain(`href="${APP}/presenca#token=tok&#38;action=cancel"`);
    expect(exam.html).toContain('Não vou poder ir');
  });
});

describe('welcome e-mail', () => {
  it('points an english reader to the "Forgot password" link of the sign-in screen', () => {
    const mail = welcomeEmail('a@email.com', `${APP}/redefinir-senha#token=x`, 72, 'en');

    expect(mail.subject).toBe('Your Saúde+ account was created');
    expect(mail.text).toContain('within 72 hours');
    expect(mail.text).toContain('tap "Forgot password" on the sign-in screen');
  });
});

describe('clinic date and time', () => {
  it('writes the hour without a leading zero in english and keeps portuguese as before', () => {
    const afternoon = new Date('2026-11-23T17:30:00.000Z');
    const early = new Date('2026-11-23T03:05:00.000Z');

    expect(clinicDateTime('en').format(afternoon)).toBe('11/23/2026, 2:30 PM');
    expect(clinicDateTime('pt').format(afternoon)).toBe('23/11/2026, 14:30');
    expect(clinicDateTime('pt').format(early)).toBe('23/11/2026, 00:05');
  });
});
