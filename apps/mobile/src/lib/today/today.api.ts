import { apiGet } from '../api';
import type { AgendaItem } from './todayModel';

export interface Agenda { timezone: string; from: string; to: string; items: AgendaItem[]; meetingsAvailable: boolean }
export interface TodayDeferral { id: string; itemKey: string; localDate: string }

export const getAgenda = (from: string, to: string) => apiGet<Agenda>('/me/agenda', { params: { from, to } });
export const getTodayDeferrals = (date: string) => apiGet<TodayDeferral[]>('/me/today-deferrals', { params: { date } });
