import { apiGet, apiPost } from './client';

export interface PlatformCompany {
  id: string; name: string; slug: string; isActive: boolean; createdAt: string; signupCode: string | null;
  planTier: string | null; subscriptionStatus: string | null; trialEndsAt: string | null; currentPeriodEnd: string | null;
  activeUsers: number; activeProjects: number; superAdmins: number;
}
export interface CreatedPlatformCompany {
  id: string; name: string; slug: string; signupCode: string; superAdminEmail: string; invitationSent: boolean; invitationLink?: string;
}
export interface CreatePlatformCompanyPayload { companyName: string; superAdminEmail: string; planTier?: string; renewalDate?: string }

export const listPlatformCompanies = () => apiGet<PlatformCompany[]>('/platform/companies');
export const createPlatformCompany = (p: CreatePlatformCompanyPayload) => apiPost<CreatedPlatformCompany>('/platform/companies', p);
export const suspendPlatformCompany = (id: string) => apiPost<{ id: string; isActive: boolean }>(`/platform/companies/${id}/suspend`, {});
export const reactivatePlatformCompany = (id: string) => apiPost<{ id: string; isActive: boolean }>(`/platform/companies/${id}/reactivate`, {});
export const regeneratePlatformCompanyCode = (id: string) => apiPost<{ signupCode: string }>(`/platform/companies/${id}/signup-code/regenerate`, {});
export const reinvitePlatformSuperAdmin = (id: string) => apiPost<{ superAdminEmail: string; invitationSent: boolean; invitationLink?: string }>(`/platform/companies/${id}/reinvite-super-admin`, {});
