import nodemailer from 'nodemailer';
import { describe, expect, it, vi } from 'vitest';
import { captureLogger } from './support/capture-logger.js';
import { ConsoleMailer } from '@/mail/console-mailer.js';
import { composeMail } from '@/mail/compose.js';
import { createMailer, MailQueue, type MailMessage } from '@/mail/index.js';
import { createSmtpTransport, SmtpMailer } from '@/mail/smtp-mailer.js';
import { MemoryMailer } from './support/memory-mailer.js';

const message: MailMessage = {
  to: 'ana.silva@email.com',
  subject: 'Redefinição de senha',
  html: '<p>Use o link para redefinir a senha.</p>',
  text: 'Use o link para redefinir a senha.',
};

describe('MailQueue', () => {
  it('sends outside the request and lets callers wait for delivery', async () => {
    const { logger } = captureLogger();
    const mailer = new MemoryMailer();
    const queue = new MailQueue(mailer, logger);

    queue.enqueue(message);
    expect(mailer.sent).toHaveLength(0);
    await queue.drain();

    expect(mailer.sent).toEqual([message]);
  });

  it('logs a failed delivery without throwing or exposing the recipient', async () => {
    const { logger, lines } = captureLogger();
    const failing = {
      send: () =>
        Promise.reject(Object.assign(new Error('Invalid login: 535 secret'), { code: 'EAUTH', responseCode: 535 })),
    };
    const queue = new MailQueue(failing, logger);

    expect(() => queue.enqueue(message)).not.toThrow();
    await queue.drain();

    const output = lines.join('');
    expect(output).toContain('E-mail delivery failed');
    expect(output).toContain('EAUTH');
    expect(output).not.toContain(message.to);
    expect(output).not.toContain('secret');
  });
});

describe('mail queue limits', () => {
  it('drops messages once too many are waiting instead of growing without bound', () => {
    const { logger, lines } = captureLogger();
    let release: () => void = () => undefined;
    const stuck = { send: () => new Promise<void>((resolve) => (release = resolve)) };
    const queue = new MailQueue(stuck, logger);

    const accepted = Array.from({ length: 201 }, () => queue.enqueue(message));

    expect(accepted.filter(Boolean)).toHaveLength(200);
    expect(accepted.at(-1)).toBe(false);
    expect(lines.join('')).toContain('E-mail queue full');
    release();
  });

  it('keeps notification mail from using the room reserved for transactional mail', () => {
    const { logger } = captureLogger();
    const stuck = { send: () => new Promise<void>(() => undefined) };
    const queue = new MailQueue(stuck, logger);

    const notices = Array.from({ length: 150 }, () => queue.enqueue(message, 'notification'));

    expect(notices.filter(Boolean)).toHaveLength(100);
    expect(queue.enqueue(message)).toBe(true);
    expect(queue.enqueue(message, 'notification')).toBe(false);
  });

  it('sends transactional mail ahead of the notifications that are still waiting', async () => {
    const { logger } = captureLogger();
    const mailer = new MemoryMailer();
    const queue = new MailQueue(mailer, logger);

    ['n1', 'n2', 'n3', 'n4'].forEach((subject) => queue.enqueue({ ...message, subject }, 'notification'));
    queue.enqueue({ ...message, subject: 'reset' });
    await queue.drain();

    expect(mailer.sent.map(({ subject }) => subject)).toEqual(['n1', 'n2', 'reset', 'n3', 'n4']);
  });
});

describe('createMailer', () => {
  it('refuses the smtp driver without credentials instead of falling back to the log', () => {
    const { logger } = captureLogger();

    expect(() => createMailer({ NODE_ENV: 'test', MAIL_DRIVER: 'smtp', SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: 465 }, logger),
    ).toThrow(/required for smtp/);
  });
});

describe('createSmtpTransport', () => {
  const credentials = { host: 'smtp.example.com', user: 'user', pass: 'pass' };

  it.each([587, 25])('requires STARTTLS with TLS 1.2 or newer on port %i', (port) => {
    const { options } = createSmtpTransport({ ...credentials, port });

    expect(options).toMatchObject({ secure: false, requireTLS: true, tls: { minVersion: 'TLSv1.2' } });
  });

  it('uses implicit TLS on port 465', () => {
    const { options } = createSmtpTransport({ ...credentials, port: 465 });

    expect(options).toMatchObject({ secure: true, requireTLS: false, tls: { minVersion: 'TLSv1.2' } });
  });
});

describe('mail drivers', () => {
  it('sends through SMTP with the configured sender', async () => {
    const transporter = nodemailer.createTransport({ jsonTransport: true });
    const sendMail = vi.spyOn(transporter, 'sendMail');

    await new SmtpMailer(transporter, 'Saúde+ <saudemais.app@gmail.com>').send(message);

    expect(sendMail).toHaveBeenCalledWith({ from: 'Saúde+ <saudemais.app@gmail.com>', ...message });
  });

  it('includes the logo as an inline image in the generated email', async () => {
    const transporter = nodemailer.createTransport({ streamTransport: true, buffer: true });
    const delivery = vi.spyOn(transporter, 'sendMail');
    const branded = composeMail({
      to: message.to,
      locale: 'pt',
      subject: message.subject,
      paragraphs: ['Use o link para redefinir a senha.'],
      link: { href: 'https://app.saudemais.test/redefinir-senha', label: 'Redefinir minha senha' },
    });

    await new SmtpMailer(transporter, 'Saúde+ <saudemais.app@gmail.com>').send(branded);

    const { message: raw } = (await delivery.mock.results[0]?.value) as { message: Buffer };
    const mime = raw.toString();
    expect(mime).toContain('Content-Type: multipart/related');
    expect(mime).toContain('Content-Type: image/png; name=email-logo.png');
    expect(mime).toContain('Content-Disposition: inline; filename=email-logo.png');
    expect(mime).toContain(`Content-ID: <${branded.attachments?.[0]?.cid}>`);
  });

  it('writes the message to the log in development', async () => {
    const { logger, lines } = captureLogger();

    await new ConsoleMailer(logger).send(message);

    expect(lines.join('')).toContain(message.subject);
  });

  it('keeps the recipient and body out of the log outside development', async () => {
    const { logger, lines } = captureLogger();

    await createMailer({ NODE_ENV: 'production', MAIL_DRIVER: 'console', SMTP_HOST: '', SMTP_PORT: 465 }, logger).send(
      message,
    );

    const output = lines.join('');
    expect(output).toContain(message.subject);
    expect(output).not.toContain(message.to);
    expect(output).not.toContain(message.text);
  });

  it('writes the recipient and body to the log in development', async () => {
    const { logger, lines } = captureLogger();

    await createMailer({ NODE_ENV: 'development', MAIL_DRIVER: 'console', SMTP_HOST: '', SMTP_PORT: 465 }, logger).send(
      message,
    );

    expect(lines.join('')).toContain(message.to);
  });

  it('keeps SMTP passwords out of the logs', () => {
    const { logger, lines } = captureLogger();

    logger.info({ auth: { user: 'saudemais.app@gmail.com', pass: 'APPPASSWORD' }, SMTP_PASS: 'APPPASSWORD' });

    expect(lines.join('')).not.toContain('APPPASSWORD');
  });
});
