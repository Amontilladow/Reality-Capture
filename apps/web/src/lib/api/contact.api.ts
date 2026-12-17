import { apiPost } from './client';

export const CONTACT_EMAILS = [
  { address: 'mail@m4os.com', purpose: 'General enquiries and support' },
  { address: 'info@m4os.com', purpose: 'Company information, demos and partnerships' },
];

export interface ContactPrefill {
  name?: string;
  company?: string;
  email?: string;
}

export interface ContactPayload {
  name: string;
  company: string;
  email: string;
  phone: string;
  whatsapp?: string;
  question: string;
  source: 'landing' | 'app';
  website?: string;
  elapsedMs: number;
}

export function sendContactRequest(payload: ContactPayload) {
  return apiPost<void>('/contact', payload);
}
