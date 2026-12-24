import { useMemo, useState } from 'react';
import { AlertCircle, RefreshCw, Sparkles } from 'lucide-react';
import { DexFilterBar } from './DexFilterBar';
import { DexHeader } from './DexHeader';
import { LockedDexCard } from './LockedDexCard';
import { UnlockedDexCard } from './UnlockedDexCard';
import { filterDexEntries } from './filtering';
import {
  DEFAULT_REGION_ID,
  useRegionalDex,
  useRegions,
} from './hooks';
import type {
  CategoryFilter,
  HabitatFilter,
  LockStatusFilter,
  RegionalDexResponse,
  RegionsResponse,
} from './types';

export interface DexPageProps {
  regionsFetcher?: (token: string) => Promise<RegionsResponse>;
  dexFetcher?: (regionId: string, token: string) => Promise<RegionalDexResponse>;
  onSelectSpecies?: (regionId: string, scientificName: string) => void;
}

export function DexPage({
  regionsFetcher,
  dexFetcher,
  onSelectSpecies,
}: DexPageProps = {}) {
  const {
    regions,
    selectedRegionId,
    selectedRegion,
    setSelectedRegionId,
    error: regionsError,
    refetch: refetchRegions,
  } = useRegions({
    fetcher: regionsFetcher,
    initialRegionId: DEFAULT_REGION_ID,
  });

  const {
    data: dexData,
    loading: dexLoading,
    error: dexError,
    refetch: refetchDex,
  } = useRegionalDex(selectedRegionId, {
    fetcher: dexFetcher,
  });

  const [habitat, setHabitat] = useState<HabitatFilter>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [status, setStatus] = useState<LockStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const regionDisplayName =
    dexData?.region?.display_name ??
    selectedRegion?.display_name ??
    (selectedRegionId === 'swfl' ? 'Southwest Florida' : selectedRegionId);

  const allEntries = useMemo(() => dexData?.entries ?? [], [dexData]);

  const filteredEntries = useMemo(
    () =>
      filterDexEntries(allEntries, {
        habitat,
        category,
        status,
        searchQuery,
      }),
    [allEntries, habitat, category, status, searchQuery],
  );

  const seededEntries = useMemo(
    () => filteredEntries.filter((entry) => !entry.is_bonus),
    [filteredEntries],
  );

  const bonusEntries = useMemo(
    () =>
      filteredEntries.filter(
        (entry): entry is Extract<typeof entry, { locked: false }> =>
          !entry.locked && entry.is_bonus,
      ),
    [filteredEntries],
  );

  const handleResetFilters = () => {
    setHabitat('all');
    setCategory('all');
    setStatus('all');
    setSearchQuery('');
  };

  return (
    <div className="space-y-5">
      <DexHeader
        regionDisplayName={regionDisplayName}
        regions={regions}
        selectedRegionId={selectedRegionId}
        onSelectRegion={setSelectedRegionId}
        summary={dexData?.summary ?? null}
      />

      <DexFilterBar
        habitat={habitat}
        onHabitatChange={setHabitat}
        category={category}
        onCategoryChange={setCategory}
        status={status}
        onStatusChange={setStatus}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        visibleCount={filteredEntries.length}
        totalCount={allEntries.length}
      />

      {(regionsError || dexError) && (
        <section
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border-2 border-coral/40 bg-coral-light p-4 text-sm text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-coral" aria-hidden="true" />
            <div>
              <p className="font-extrabold text-coral">Unable to load Wildlife Dex</p>
              <p className="text-xs font-medium text-ink-muted">
                {dexError ?? regionsError}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              refetchRegions();
              refetchDex();
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-coral px-4 py-2 text-xs font-extrabold text-white transition hover:bg-gulf-deep"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </section>
      )}

      {dexLoading ? (
        <section
          aria-label="Loading Wildlife Dex entries"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          {Array.from({ length: 8 }).map((_, idx) => (
            <div
              key={idx}
              className="h-52 animate-pulse rounded-2xl border-2 border-border-coastal bg-surface p-4"
            >
              <div className="h-4 w-16 rounded bg-sand" />
              <div className="my-4 h-24 rounded-xl bg-sand" />
              <div className="h-4 w-24 rounded bg-sand" />
            </div>
          ))}
        </section>
      ) : !dexError && filteredEntries.length === 0 ? (
        <section className="rounded-2xl border-2 border-border-coastal bg-surface p-8 text-center shadow-sm">
          <p className="text-base font-extrabold text-gulf-deep">
            No matching wildlife entries
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            {searchQuery.trim().length > 0
              ? 'No unlocked species matched your search. Locked wildlife cannot be searched until you discover them.'
              : 'Try adjusting your habitat, category, or status filters.'}
          </p>
          <button
            type="button"
            onClick={handleResetFilters}
            className="mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gulf-deep px-4 py-2 text-sm font-bold text-white transition hover:bg-mangrove"
          >
            Reset Filters
          </button>
        </section>
      ) : (
        <>
          {seededEntries.length > 0 && (
            <section aria-label="Regional Wildlife Dex grid">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {seededEntries.map((entry) =>
                  entry.locked ? (
                    <LockedDexCard key={`locked-${entry.dex_number}`} entry={entry} />
                  ) : (
                    <UnlockedDexCard
                      key={`unlocked-${entry.scientific_name}`}
                      entry={entry}
                      onSelect={
                        onSelectSpecies
                          ? (selected) =>
                              onSelectSpecies(selectedRegionId, selected.scientific_name)
                          : undefined
                      }
                    />
                  ),
                )}
              </div>
            </section>
          )}

          {bonusEntries.length > 0 && (
            <section
              aria-label="Bonus Discoveries"
              className="space-y-3 border-t-2 border-border-coastal pt-4"
            >
              <div className="flex items-center gap-2 text-coral">
                <Sparkles className="h-5 w-5" aria-hidden="true" />
                <h2 className="text-lg font-extrabold tracking-tight">
                  Bonus Discoveries
                </h2>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {bonusEntries.map((entry) => (
                  <UnlockedDexCard
                    key={`bonus-${entry.scientific_name}`}
                    entry={entry}
                    onSelect={
                      onSelectSpecies
                        ? (selected) =>
                            onSelectSpecies(selectedRegionId, selected.scientific_name)
                        : undefined
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
