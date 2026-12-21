import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { buildPasswordResetEmail } from './password-reset-email';
import { buildInvitationEmail } from './invitation-email';

export interface EmailReceipt {
  messageId: string;
  accepted: string[];
  rejected: string[];
}

// Small, single-purpose: real email delivery for password resets and
// invitations, via
// nodemailer's SMTP transport (already an installed dependency, never
// previously used anywhere in this app). Deliberately throws on any
// failure (not configured, can't connect, rejected send) rather than
// swallowing it itself: the caller (AuthService.forgotPassword(), per its
// own enumeration-protection requirement) decides whether/how to hide that
// from the end user. This service has no opinion on that; it just sends,
// or explains why it couldn't.
@Injectable()
export class EmailService {
  private readonly logger = new Logger(EmailService.name);
  private transporter: nodemailer.Transporter | null = null;

  constructor(private readonly config: ConfigService) {}

  private isConfigured(): boolean {
    return Boolean(
      this.config.get<string>('email.smtpHost')
      && this.config.get<string>('email.smtpUser')
      && this.config.get<string>('email.smtpPassword')
      && this.config.get<string>('email.smtpFrom'),
    );
  }

  private getTransporter(): nodemailer.Transporter {
    if (!this.transporter) {
      this.transporter = nodemailer.createTransport({
        host: this.config.get<string>('email.smtpHost'),
        port: this.config.get<number>('email.smtpPort'),
        // 465 is SMTPS (implicit TLS); every other common port (587, 25) uses STARTTLS instead.
        secure: this.config.get<number>('email.smtpPort') === 465,
        auth: {
          user: this.config.get<string>('email.smtpUser'),
          pass: this.config.get<string>('email.smtpPassword'),
        },
      });
    }
    return this.transporter;
  }

  // Generic entry point, added for the notification engine's email channel
  // (NotificationEmailProcessor) so it isn't locked to password-reset
  // copy; sendPasswordResetEmail below is now just a canned call into this.
  async send(to: string, subject: string, text: string, html: string, replyTo?: string): Promise<EmailReceipt> {
    if (!this.isConfigured()) {
      throw new Error('SMTP is not configured (SMTP_HOST/SMTP_USER/SMTP_PASSWORD/SMTP_FROM) -- cannot send email.');
    }
    const info = await this.getTransporter().sendMail({
      from: this.config.get<string>('email.smtpFrom'),
      to,
      subject,
      text,
      html,
      ...(replyTo ? { replyTo } : {}),
    });
    const accepted = (info.accepted ?? []).map(String);
    const rejected = (info.rejected ?? []).map(String);
    // The provider message id is what mail-tenant administrators need for a message trace.
    this.logger.log(`Email "${subject}" sent to ${to} (messageId ${String(info.messageId)}, accepted ${accepted.length}, rejected ${rejected.length})`);
    return { messageId: String(info.messageId ?? ''), accepted, rejected };
  }

  async sendPasswordResetEmail(to: string, resetLink: string): Promise<EmailReceipt> {
    const { subject, text, html } = buildPasswordResetEmail(to, resetLink);
    return this.send(to, subject, text, html);
  }

  async sendInvitationEmail(to: string, acceptLink: string, personalMessage?: string | null): Promise<EmailReceipt> {
    const { subject, text, html } = buildInvitationEmail(to, acceptLink, personalMessage);
    return this.send(to, subject, text, html);
  }
}
