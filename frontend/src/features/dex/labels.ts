import type { HabitatType, NativeStatus, WildlifeCategory } from './types';

export const CATEGORY_ORDER: readonly WildlifeCategory[] = [
  'fish',
  'reptile_amphibian',
  'mammal',
  'bird',
  'invertebrate',
] as const;

export const CATEGORY_LABELS: Record<WildlifeCategory, string> = {
  fish: 'Fish',
  reptile_amphibian: 'Reptiles & Amphibians',
  mammal: 'Mammals',
  bird: 'Birds',
  invertebrate: 'Invertebrates',
};

export const CATEGORY_SHORT_LABELS: Record<WildlifeCategory, string> = {
  fish: 'Fish',
  reptile_amphibian: 'Reptiles',
  mammal: 'Mammals',
  bird: 'Birds',
  invertebrate: 'Invertebrates',
};

export const HABITAT_LABELS: Record<HabitatType, string> = {
  land: 'Land',
  water: 'Water',
  both: 'Land & Water',
};

export const NATIVE_STATUS_LABELS: Record<NativeStatus, string> = {
  native: 'Native',
  invasive: 'Invasive',
  migratory: 'Migratory',
};

export function formatDexNumber(dexNumber: number): string {
  return `#${String(dexNumber).padStart(3, '0')}`;
}
