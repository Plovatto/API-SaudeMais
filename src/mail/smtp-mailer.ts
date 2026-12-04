import nodemailer, { type Transporter } from 'nodemailer';
import { MAIL_CONCURRENCY } from './mail-queue.js';
import type { MailMessage, Mailer } from './mailer.js';

interface SmtpConfig {
  host: string;
  port: number;
  user: string;
  pass: string;
}

export function createSmtpTransport({ host, port, user, pass }: SmtpConfig): Transporter {
  const secure = port === 465;
  return nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    tls: { minVersion: 'TLSv1.2' },
    auth: { user, pass },
    pool: true,
    maxConnections: MAIL_CONCURRENCY,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    dnsTimeout: 10_000,
    socketTimeout: 30_000,
  });
}

export class SmtpMailer implements Mailer {
  constructor(
    private readonly transporter: Transporter,
    private readonly from: string,
  ) {}

  async send(message: MailMessage): Promise<void> {
    await this.transporter.sendMail({ ...message, from: this.from });
  }
}
