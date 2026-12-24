import type { MapFilterState, MapSighting } from './types';

export interface UnlockedSpeciesOption {
  scientific_name: string;
  common_name: string;
  dex_number: number;
  is_bonus: boolean;
  count: number;
}

export function filterMapSightings(
  sightings: readonly MapSighting[],
  filters: MapFilterState,
): MapSighting[] {
  return sightings.filter((sighting) => {
    if (filters.habitat === 'land') {
      if (sighting.habitat_type !== 'land' && sighting.habitat_type !== 'both') {
        return false;
      }
    } else if (filters.habitat === 'water') {
      if (sighting.habitat_type !== 'water' && sighting.habitat_type !== 'both') {
        return false;
      }
    }

    if (filters.category !== 'all' && sighting.category !== filters.category) {
      return false;
    }

    if (filters.species !== 'all' && sighting.scientific_name !== filters.species) {
      return false;
    }

    return true;
  });
}

export function extractUnlockedSpeciesOptions(
  sightings: readonly MapSighting[],
): UnlockedSpeciesOption[] {
  const bySlug = new Map<string, UnlockedSpeciesOption>();

  for (const sighting of sightings) {
    const existing = bySlug.get(sighting.scientific_name);
    if (existing) {
      existing.count += 1;
    } else {
      bySlug.set(sighting.scientific_name, {
        scientific_name: sighting.scientific_name,
        common_name: sighting.common_name,
        dex_number: sighting.dex_number,
        is_bonus: sighting.is_bonus,
        count: 1,
      });
    }
  }

  return Array.from(bySlug.values()).sort((a, b) => {
    const bonusDiff = (a.is_bonus ? 1 : 0) - (b.is_bonus ? 1 : 0);
    if (bonusDiff !== 0) return bonusDiff;
    if (a.dex_number !== b.dex_number) return a.dex_number - b.dex_number;
    return a.common_name.localeCompare(b.common_name);
  });
}
