import type { HabitatType, NativeStatus, WildlifeCategory } from '../dex/types';

export interface PresignResponse {
  upload_url: string;
  upload_key: string;
  content_type: string;
  expires_in: number;
  max_bytes: number;
}

export interface IdentifyCandidate {
  common_name: string;
  scientific_name: string;
  scientific_display_name: string;
  confidence: number;
  category: WildlifeCategory;
  habitat_type: HabitatType;
  brief_distinguishing_note: string;
  catalog_status: 'seeded' | 'bonus';
  is_bonus: boolean;
  dex_number: number | null;
}

export interface IdentifyResponse {
  region_id: string;
  region_display_name: string;
  upload_key: string;
  is_wildlife: boolean;
  valid_in_region: boolean;
  rejection_reason: string | null;
  top_match: IdentifyCandidate | null;
  runner_ups: IdentifyCandidate[];
  candidates: IdentifyCandidate[];
}

export interface Citation {
  title: string;
  url: string;
}

export interface SpeciesProfile {
  region_id: string;
  dex_number: number;
  is_bonus: boolean;
  scientific_name: string;
  scientific_display_name: string;
  common_name: string;
  category: WildlifeCategory;
  habitat_type: HabitatType;
  native_status: NativeStatus;
  size_summary: string;
  weight_summary: string;
  blurb: string;
  safety_note: string;
  is_venomous_or_hazardous: boolean;
  citations: Citation[];
  regional_habitat: string;
  regulation_note: string;
  trophy_photo_url: string | null;
}

export interface SightingRecord {
  sighting_id: string;
  region_id: string;
  scientific_name: string;
  observed_at: string;
  photo_key: string;
  thumbnail_key: string;
  photo_url: string | null;
  thumbnail_url: string | null;
  location_label: string | null;
  lat: number | null;
  lng: number | null;
  notes: string;
  is_trophy?: boolean;
  created_at: string;
  updated_at: string;
}

export interface UnlockRecord {
  region_id: string;
  scientific_name: string;
  sighting_count: number;
  unlocked_at: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
  trophy_photo_key: string | null;
  trophy_photo_url: string | null;
  trophy_sighting_id: string | null;
}

export interface CreateSightingPayload {
  upload_key: string;
  scientific_name?: string;
  scientific_display_name?: string;
  common_name?: string;
  category?: WildlifeCategory;
  habitat_type?: HabitatType;
  manual_species_name?: string;
  observed_at: string;
  location_label?: string | null;
  lat?: number | null;
  lng?: number | null;
  notes?: string;
}

export interface CreateSightingResponse {
  newly_unlocked: boolean;
  sighting: SightingRecord;
  unlock: UnlockRecord;
  species: SpeciesProfile;
}
