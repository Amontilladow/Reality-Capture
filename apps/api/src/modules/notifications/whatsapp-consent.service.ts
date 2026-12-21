import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../database/database.service';
import { normalizeE164, WHATSAPP_CONSENT_TEXT_VERSION } from './whatsapp-phone';

export interface WhatsAppConsentState {
  optedIn: boolean;
  phone: string | null;         // digits with country code, as confirmed by the user
  consentedAt: string | null;
  consentSource: string | null;
  optedOutAt: string | null;
  consentTextVersion: string | null;
}

// WhatsApp consent is its own explicit record, separate from having a phone number on the profile and
// separate from the in-app notification preferences. In-app project notifications are mandatory and
// are never affected by anything stored here.
@Injectable()
export class WhatsAppConsentService {
  constructor(private readonly db: DatabaseService) {}

  async get(companyId: string, userId: string): Promise<WhatsAppConsentState> {
    const [row] = await this.db.withTenant(companyId, sql => sql`
      SELECT opted_in, phone_e164, consented_at, consent_source, opted_out_at, consent_text_version
      FROM user_whatsapp_consent WHERE user_id = ${userId}
    `);
    return {
      optedIn: Boolean(row?.optedIn), phone: (row?.phoneE164 as string | null) ?? null, consentedAt: (row?.consentedAt as string | null) ?? null,
      consentSource: (row?.consentSource as string | null) ?? null, optedOutAt: (row?.optedOutAt as string | null) ?? null,
      consentTextVersion: (row?.consentTextVersion as string | null) ?? null,
    };
  }

  // optIn=true needs an explicit phone number with a country code; optIn=false takes effect immediately
  // (the dispatcher and the sender both re-read this row right before sending).
  async set(companyId: string, userId: string, input: { optIn: boolean; phone?: string | null; source?: string }): Promise<WhatsAppConsentState> {
    const source = input.source ?? 'web_settings';
    const current = await this.get(companyId, userId);
    if (input.optIn) {
      const phone = normalizeE164(input.phone ?? current.phone);
      if (!phone) {
        throw new BadRequestException('Enter your WhatsApp number including the country code, for example +971 50 123 4567.');
      }
      await this.db.withTenant(companyId, async (sql) => {
        await sql`
          INSERT INTO user_whatsapp_consent (user_id, company_id, phone_e164, opted_in, consented_at, consent_source, consent_text_version, opted_out_at, updated_at)
          VALUES (${userId}, ${companyId}, ${phone}, true, now(), ${source}, ${WHATSAPP_CONSENT_TEXT_VERSION}, NULL, now())
          ON CONFLICT (user_id) DO UPDATE SET phone_e164 = EXCLUDED.phone_e164, opted_in = true,
            consented_at = CASE WHEN user_whatsapp_consent.opted_in AND user_whatsapp_consent.phone_e164 = EXCLUDED.phone_e164
                                THEN user_whatsapp_consent.consented_at ELSE now() END,
            consent_source = EXCLUDED.consent_source, consent_text_version = EXCLUDED.consent_text_version, opted_out_at = NULL, updated_at = now()
        `;
        if (!current.optedIn) await sql`INSERT INTO user_whatsapp_consent_log (company_id, user_id, action, phone_e164, source) VALUES (${companyId}, ${userId}, 'opt_in', ${phone}, ${source})`;
        else if (current.phone !== phone) await sql`INSERT INTO user_whatsapp_consent_log (company_id, user_id, action, phone_e164, source) VALUES (${companyId}, ${userId}, 'phone_changed', ${phone}, ${source})`;
      });
    } else {
      await this.db.withTenant(companyId, async (sql) => {
        await sql`
          INSERT INTO user_whatsapp_consent (user_id, company_id, phone_e164, opted_in, opted_out_at, updated_at)
          VALUES (${userId}, ${companyId}, ${current.phone}, false, now(), now())
          ON CONFLICT (user_id) DO UPDATE SET opted_in = false, opted_out_at = now(), updated_at = now()
        `;
        if (current.optedIn) await sql`INSERT INTO user_whatsapp_consent_log (company_id, user_id, action, phone_e164, source) VALUES (${companyId}, ${userId}, 'opt_out', ${current.phone}, ${source})`;
      });
    }
    return this.get(companyId, userId);
  }
}
