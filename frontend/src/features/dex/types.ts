export type WildlifeCategory =
  | 'fish'
  | 'reptile_amphibian'
  | 'mammal'
  | 'bird'
  | 'invertebrate';

export type HabitatType = 'land' | 'water' | 'both';

export type NativeStatus = 'native' | 'invasive' | 'migratory';

export type HabitatFilter = 'all' | 'land' | 'water';
export type CategoryFilter = 'all' | WildlifeCategory;
export type LockStatusFilter = 'all' | 'unlocked' | 'locked';

export interface RegionBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface RegionMetadata {
  region_id: string;
  display_name: string;
  center_lat: number;
  center_lng: number;
  default_zoom: number;
  bounds: RegionBounds;
  is_active: boolean;
  seeded_species_count?: number;
}

export interface RegionsResponse {
  regions: RegionMetadata[];
  default_region_id: string | null;
}

export interface LockedDexEntry {
  dex_number: number;
  locked: true;
  category: WildlifeCategory;
  habitat_type: HabitatType;
  is_bonus: false;
}

export interface UnlockedDexEntry {
  dex_number: number;
  locked: false;
  scientific_name: string;
  scientific_display_name: string;
  common_name: string;
  category: WildlifeCategory;
  habitat_type: HabitatType;
  native_status: NativeStatus;
  sighting_count: number;
  is_bonus: boolean;
  trophy_photo_url: string | null;
  unlocked_at?: string;
}

export type DexEntry = LockedDexEntry | UnlockedDexEntry;

export interface CompletionCounter {
  total: number;
  unlocked: number;
}

export interface DexSummary {
  total_seeded: number;
  unlocked_seeded: number;
  bonus_unlocked: number;
  total_unlocked: number;
  habitats: {
    land: CompletionCounter;
    water: CompletionCounter;
  };
  categories: Record<WildlifeCategory, CompletionCounter>;
}

export interface RegionalDexResponse {
  region_id: string;
  region?: RegionMetadata;
  summary: DexSummary;
  entries: DexEntry[];
}
