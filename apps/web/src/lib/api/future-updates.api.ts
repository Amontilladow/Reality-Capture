import { apiGet } from './client';
import type { FutureUpdateView } from '@engineeringos/types';

// The Platform Owner's Future updates list. The API answers 404 to anyone else.
// The shapes are shared with the API (@engineeringos/types).
export type { FutureUpdateArea, FutureUpdateNeed, FutureUpdateStatus } from '@engineeringos/types';
export type FutureUpdate = FutureUpdateView;

export const listFutureUpdates = () => apiGet<FutureUpdate[]>('/platform/future-updates');
