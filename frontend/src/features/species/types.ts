import type { SightingRecord, SpeciesProfile, UnlockRecord } from '../upload/types';

export interface SpeciesDetailResponse {
  region_id: string;
  species: SpeciesProfile;
  unlock: UnlockRecord;
  sightings: SightingRecord[];
}

export interface UpdateSightingPayload {
  notes?: string;
  observed_at?: string;
  location_label?: string | null;
  lat?: number | null;
  lng?: number | null;
}

export interface UpdateSightingResponse {
  sighting: SightingRecord;
}

export interface DeleteSightingResponse {
  deleted_sighting_id: string;
  region_id: string;
  scientific_name: string;
  relocked: boolean;
  remaining_sightings: number;
  new_trophy_photo_url: string | null;
  new_trophy_sighting_id: string | null;
}

export interface SetTrophyResponse {
  region_id: string;
  scientific_name: string;
  trophy_sighting_id: string;
  trophy_photo_key: string;
  trophy_photo_url: string | null;
}
