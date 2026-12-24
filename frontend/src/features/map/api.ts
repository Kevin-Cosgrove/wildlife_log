import { apiFetch } from '../../lib/api';
import type { SightingsMapResponse } from './types';

export async function fetchSightingsMap(
  regionId: string,
  token: string,
): Promise<SightingsMapResponse> {
  return apiFetch<SightingsMapResponse>(
    `/regions/${encodeURIComponent(regionId)}/sightings/map`,
    token,
    { method: 'GET' },
  );
}
