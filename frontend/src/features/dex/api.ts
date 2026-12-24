import { apiFetch } from '../../lib/api';
import type { RegionalDexResponse, RegionsResponse } from './types';

export async function fetchRegions(token: string): Promise<RegionsResponse> {
  return apiFetch<RegionsResponse>('/regions', token, { method: 'GET' });
}

export async function fetchRegionalDex(
  regionId: string,
  token: string,
): Promise<RegionalDexResponse> {
  return apiFetch<RegionalDexResponse>(
    `/regions/${encodeURIComponent(regionId)}/dex`,
    token,
    { method: 'GET' },
  );
}
