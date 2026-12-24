import type {
  CategoryFilter,
  DexEntry,
  HabitatFilter,
  LockStatusFilter,
} from './types';

export interface DexFilterCriteria {
  habitat: HabitatFilter;
  category: CategoryFilter;
  status: LockStatusFilter;
  searchQuery: string;
}

export function matchesHabitatFilter(
  entryHabitat: DexEntry['habitat_type'],
  filter: HabitatFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'land') {
    return entryHabitat === 'land' || entryHabitat === 'both';
  }
  return entryHabitat === 'water' || entryHabitat === 'both';
}

export function filterDexEntries(
  entries: readonly DexEntry[],
  criteria: DexFilterCriteria,
): DexEntry[] {
  const normalizedQuery = criteria.searchQuery.trim().toLowerCase();

  const filtered = entries.filter((entry) => {
    if (!matchesHabitatFilter(entry.habitat_type, criteria.habitat)) {
      return false;
    }

    if (criteria.category !== 'all' && entry.category !== criteria.category) {
      return false;
    }

    if (criteria.status === 'unlocked' && entry.locked) {
      return false;
    }
    if (criteria.status === 'locked' && !entry.locked) {
      return false;
    }

    if (normalizedQuery.length > 0) {
      // Spoiler-safe guarantee: locked entries NEVER match text search.
      if (entry.locked) {
        return false;
      }
      const haystack = `${entry.common_name} ${entry.scientific_display_name} ${entry.scientific_name}`.toLowerCase();
      if (!haystack.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });

  return [...filtered].sort((a, b) => {
    const bonusDiff = Number(a.is_bonus) - Number(b.is_bonus);
    if (bonusDiff !== 0) return bonusDiff;
    return a.dex_number - b.dex_number;
  });
}
