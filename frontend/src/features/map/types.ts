import type {
  CategoryFilter,
  HabitatFilter,
  HabitatType,
  RegionMetadata,
  WildlifeCategory,
} from '../dex/types';

export interface MapSighting {
  sighting_id: string;
  region_id: string;
  scientific_name: string;
  scientific_display_name: string;
  common_name: string;
  dex_number: number;
  is_bonus: boolean;
  category: WildlifeCategory;
  habitat_type: HabitatType;
  observed_at: string;
  location_label: string | null;
  lat: number;
  lng: number;
  notes: string;
  thumbnail_url: string | null;
}

export interface SightingsMapResponse {
  region_id: string;
  region?: RegionMetadata;
  count: number;
  sightings: MapSighting[];
}

export interface MapViewport {
  centerLat: number;
  centerLng: number;
  zoom: number;
}

export interface MapFilterState {
  habitat: HabitatFilter;
  category: CategoryFilter;
  species: string; // 'all' or scientific_name slug
}
