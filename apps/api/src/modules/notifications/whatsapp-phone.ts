// Strict E.164 handling for WhatsApp recipients. A person must type their country code: the
// system never guesses a country for a bare local number (a wrong guess messages a stranger).
//   "+971 50 123 4567" -> "971501234567"      "00971501234567" -> "971501234567"
//   "050 123 4567"     -> null (no country code)   "12345" -> null (too short)
// Returns Meta's wire format (digits only, country code first, no '+') or null when unusable.
export function normalizeE164(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!/^[+0-9][0-9\s().-]*$/.test(trimmed)) return null;
  const hasPlus = trimmed.startsWith('+');
  let digits = trimmed.replace(/\D/g, '');
  if (!hasPlus && digits.startsWith('00')) digits = digits.slice(2);
  else if (!hasPlus) return null; // no '+' and no '00': a national number, country unknown
  if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
  return digits;
}

export const WHATSAPP_CONSENT_TEXT_VERSION = '2026-12-v1';
