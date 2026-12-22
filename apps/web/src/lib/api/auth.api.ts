import type { AuthenticatedUser, CompanyRole, LoginResult } from '@engineeringos/types';
import { apiPost, apiGet } from './client';

export interface LoginPayload {
  email: string;
  password: string;
}

export type { LoginResult } from '@engineeringos/types';

export function login(payload: LoginPayload) {
  return apiPost<LoginResult>('/auth/login', payload);
}

// No refreshToken to pass: the API reads it from the httpOnly cookie
// (see api.ts's `http` instance, which always sends withCredentials: true).
export function logout() {
  return apiPost<void>('/auth/logout', {});
}

export function fetchMe() {
  return apiGet<AuthenticatedUser & { requestedCompanyRole?: CompanyRole }>('/auth/me');
}

export interface AcceptInvitationPayload {
  token: string;
  firstName: string;
  lastName: string;
  password: string;
  // Omitted when the inviter assigned the position: the server ignores it then.
  requestedRole?: CompanyRole;
}

export function getInvitation(token: string) {
  return apiGet<{ email: string; position: CompanyRole | null }>(`/auth/invitation?token=${encodeURIComponent(token)}`);
}

export function acceptInvitation(payload: AcceptInvitationPayload) {
  return apiPost<LoginResult>('/auth/accept-invitation', payload);
}

export interface SelfSignupPayload {
  signupCode: string;
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  // The external firm this person actually works for (e.g. "AECOM");
  // distinct from requestedRole, their internal position.
  // Left out for a company whose code is locked: the company's own name is used and an admin sets the position.
  organizationName?: string;
  requestedRole?: CompanyRole;
}

export function getSignupInfo(code: string) {
  return apiGet<{ companyName: string; locked: boolean }>(`/auth/signup-info?code=${encodeURIComponent(code)}`);
}

export function selfSignup(payload: SelfSignupPayload) {
  return apiPost<LoginResult>('/auth/self-signup', payload);
}

export function forgotPassword(email: string) {
  return apiPost<{ message: string }>('/auth/forgot-password', { email });
}

export function resetPassword(payload: { token: string; newPassword: string }) {
  return apiPost<{ message: string }>('/auth/reset-password', payload);
}

export interface RegisterCompanyPayload {
  companyName: string;
  slug: string;
  adminEmail: string;
  adminFirstName: string;
  adminLastName: string;
  adminPassword: string;
  /** One-time invitation token issued by the platform operator (registration is invite-only). */
  inviteToken: string;
}

// Public but invite-only: creates the company and its first account (Super Admin). Returns
// no session; the page signs in with the same credentials right after.
export function registerCompany(payload: RegisterCompanyPayload) {
  return apiPost<unknown>('/company/register', payload);
}
