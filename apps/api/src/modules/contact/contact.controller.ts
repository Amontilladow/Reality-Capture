import { Body, Controller, HttpCode, HttpStatus, Logger, Post, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator';
import { EmailService } from '../email/email.service';
import { ContactRequestDto } from './dto/contact-request.dto';

export const MIN_FILL_MS = 3000;

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

// wa.me needs the full international number as digits only: no +, no 00
// prefix. A local number starting with a single 0 (e.g. 050 123 4567) is
// treated as UAE (+971), the platform's home market.
export function toWhatsAppDigits(raw: string): string {
  const d = raw.replace(/\D/g, '');
  if (d.startsWith('00')) return d.slice(2);
  if (d.startsWith('0')) return `971${d.slice(1)}`;
  return d;
}

// Strips CR/LF so a submitted value can never add a mail header via the subject.
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ');

// "Contact us" form on the landing page (#contact) and the in-app Contact &
// support page. Public because the landing page is signed out. Nothing is
// stored: the request is emailed to CONTACT_TO (mail@m4os.com) with
// Reply-To set to the sender, so answering is a normal email reply.
// Spam controls: a hidden trap field, a minimum fill time, and a tight
// per-IP rate limit. Bot submissions get the same 204 as real ones.
@ApiTags('contact')
@Controller('contact')
export class ContactController {
  private readonly logger = new Logger(ContactController.name);

  constructor(private readonly email: EmailService, private readonly config: ConfigService) {}

  @Public()
  @Post()
  @HttpCode(HttpStatus.NO_CONTENT)
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @ApiOperation({ summary: 'Send a contact request to the M4OS team' })
  async submit(@Body() dto: ContactRequestDto): Promise<void> {
    if (dto.website || dto.elapsedMs < MIN_FILL_MS) {
      this.logger.warn(JSON.stringify({ type: 'contact_dropped', reason: dto.website ? 'trap' : 'too_fast', source: dto.source }));
      return;
    }
    const to = this.config.get<string>('email.contactTo') || 'mail@m4os.com';
    const whatsapp = dto.whatsapp || dto.phone;
    const rows: [string, string][] = [
      ['Name', dto.name], ['Company', dto.company], ['Email', dto.email],
      ['Contact number', dto.phone], ['WhatsApp', whatsapp],
      ['Sent from', dto.source === 'app' ? 'M4OS app (Contact & support)' : 'm4os.com landing page'],
    ];
    const subject = oneLine(`M4OS contact: ${dto.name} (${dto.company})`).slice(0, 200);
    const text = `${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nQuestion:\n${dto.question}\n`;
    const waDigits = toWhatsAppDigits(whatsapp);
    const html = `
      <table cellpadding="4">${rows.map(([k, v]) => `<tr><td><b>${k}</b></td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
      <p><b>Question</b></p><p style="white-space:pre-wrap">${escapeHtml(dto.question)}</p>
      ${waDigits ? `<p><a href="https://wa.me/${waDigits}">Open WhatsApp chat</a></p>` : ''}`;
    try {
      await this.email.send(to, subject, text, html, dto.email);
    } catch (err) {
      this.logger.error(`Contact email failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException('Your message could not be sent right now. Please email mail@m4os.com directly.');
    }
  }
}
