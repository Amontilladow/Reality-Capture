import { apiGet, http } from './client';

export interface FormaRelease {
  version: string;
  releaseDate: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  requirements: string[];
  notice: string;
}

/** null while nothing is published. */
export const getFormaRelease = () => apiGet<FormaRelease | null>('/products/forma/release');

export async function fetchFormaPackage(onProgress: (received: number) => void): Promise<Blob> {
  const res = await http.get('/products/forma/download', { responseType: 'blob', onDownloadProgress: (e) => onProgress(e.loaded) });
  return res.data as Blob;
}
