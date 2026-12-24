import { apiFetch } from '../../lib/api';
import type {
  DeleteSightingResponse,
  SetTrophyResponse,
  SpeciesDetailResponse,
  UpdateSightingPayload,
  UpdateSightingResponse,
} from './types';

export async function fetchSpeciesDetail(
  regionId: string,
  scientificName: string,
  token: string,
): Promise<SpeciesDetailResponse> {
  return apiFetch<SpeciesDetailResponse>(
    `/regions/${encodeURIComponent(regionId)}/species/${encodeURIComponent(scientificName)}`,
    token,
    { method: 'GET' },
  );
}

export async function patchSighting(
  sightingId: string,
  payload: UpdateSightingPayload,
  token: string,
): Promise<UpdateSightingResponse> {
  return apiFetch<UpdateSightingResponse>(
    `/sightings/${encodeURIComponent(sightingId)}`,
    token,
    {
      method: 'PATCH',
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteSighting(
  sightingId: string,
  token: string,
): Promise<DeleteSightingResponse> {
  return apiFetch<DeleteSightingResponse>(
    `/sightings/${encodeURIComponent(sightingId)}`,
    token,
    { method: 'DELETE' },
  );
}

export async function setSpeciesTrophyPhoto(
  regionId: string,
  scientificName: string,
  sightingId: string,
  token: string,
): Promise<SetTrophyResponse> {
  return apiFetch<SetTrophyResponse>(
    `/regions/${encodeURIComponent(regionId)}/unlocks/${encodeURIComponent(scientificName)}/trophy`,
    token,
    {
      method: 'PUT',
      body: JSON.stringify({ sighting_id: sightingId }),
    },
  );
}
