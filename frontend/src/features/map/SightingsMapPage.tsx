import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Compass, MapPin, RefreshCw } from 'lucide-react';
import { MapContainer } from 'react-leaflet';
import { useAuth } from '../auth/AuthContext';
import { DEFAULT_REGION_ID, useRegions } from '../dex/hooks';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../dex/labels';
import type { CategoryFilter, HabitatFilter, RegionsResponse } from '../dex/types';
import { BundledBaseMapLayer } from './BundledBaseMapLayer';
import { ClusteredSightingsLayer } from './ClusteredSightingsLayer';
import { MapFilterBar } from './MapFilterBar';
import { SelectedSightingSheet } from './SelectedSightingSheet';
import { fetchSightingsMap } from './api';
import { extractUnlockedSpeciesOptions, filterMapSightings } from './filtering';
import {
  CATEGORY_MARKER_STYLES,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  resolveRegionViewport,
} from './mapConfig';
import type { MapSighting, SightingsMapResponse } from './types';

export interface SightingsMapPageProps {
  regionsFetcher?: (token: string) => Promise<RegionsResponse>;
  mapFetcher?: (regionId: string, token: string) => Promise<SightingsMapResponse>;
  onSelectSpecies?: (regionId: string, scientificName: string) => void;
}

export function SightingsMapPage({
  regionsFetcher,
  mapFetcher = fetchSightingsMap,
}: SightingsMapPageProps = {}) {
  const { user } = useAuth();
  const token = user?.token ?? null;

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

  const [mapData, setMapData] = useState<SightingsMapResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const [habitat, setHabitat] = useState<HabitatFilter>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [species, setSpecies] = useState<string>('all');
  const [fitNonce, setFitNonce] = useState<number>(0);
  const [selectedSightingId, setSelectedSightingId] = useState<string | null>(null);

  const refetchMap = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!token || !selectedRegionId) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    mapFetcher(selectedRegionId, token)
      .then((res) => {
        if (cancelled) return;
        setMapData(res);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load your private sightings map.';
        setMapData(null);
        setError(message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [mapFetcher, selectedRegionId, token, reloadNonce]);

  const activeRegion = mapData?.region ?? selectedRegion;
  const regionDisplayName =
    activeRegion?.display_name ??
    (selectedRegionId === 'swfl' ? 'Southwest Florida' : selectedRegionId);

  const viewport = useMemo(() => resolveRegionViewport(activeRegion), [activeRegion]);
  const allSightings = useMemo<MapSighting[]>(() => mapData?.sightings ?? [], [mapData]);

  const speciesOptions = useMemo(
    () => extractUnlockedSpeciesOptions(allSightings),
    [allSightings],
  );

  const filteredSightings = useMemo(
    () => filterMapSightings(allSightings, { habitat, category, species }),
    [allSightings, habitat, category, species],
  );

  const hasActiveFilters = habitat !== 'all' || category !== 'all' || species !== 'all';

  // Clear selection if the selected pin is filtered out
  useEffect(() => {
    if (
      selectedSightingId &&
      !filteredSightings.some((s) => s.sighting_id === selectedSightingId)
    ) {
      setSelectedSightingId(null);
    }
  }, [filteredSightings, selectedSightingId]);

  const handleResetFilters = useCallback(() => {
    setHabitat('all');
    setCategory('all');
    setSpecies('all');
  }, []);

  const handleFitToPins = useCallback(() => {
    setFitNonce((n) => n + 1);
  }, []);

  const handleSelectSighting = useCallback((sighting: MapSighting) => {
    setSelectedSightingId(sighting.sighting_id);
  }, []);

  const selectedSighting = useMemo(
    () =>
      selectedSightingId
        ? filteredSightings.find((s) => s.sighting_id === selectedSightingId) ?? null
        : null,
    [filteredSightings, selectedSightingId],
  );

  const handleCloseSheet = useCallback(() => {
    setSelectedSightingId(null);
  }, []);

  const showEmptyPrompt = !loading && !error && allSightings.length === 0;
  const showFilteredEmptyPrompt =
    !loading && !error && allSightings.length > 0 && filteredSightings.length === 0;

  return (
    <div className="space-y-4">
      <header className="flex flex-col gap-3 rounded-2xl border-2 border-border-coastal bg-surface p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gulf-deep text-white">
            <MapPin className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-gulf-deep">
              Private Sightings Map
            </h1>
            <p className="text-xs font-semibold text-ink-muted">
              {regionDisplayName} &middot; GPS coordinates are private to your account
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {regions.length > 1 && (
            <label className="inline-flex items-center gap-2 text-xs font-bold text-ink-muted">
              <span className="sr-only">Active region</span>
              <select
                aria-label="Active region"
                value={selectedRegionId}
                onChange={(e) => {
                  setSelectedRegionId(e.target.value);
                  setSelectedSightingId(null);
                  setHabitat('all');
                  setCategory('all');
                  setSpecies('all');
                }}
                className="min-h-[44px] rounded-xl border-2 border-border-coastal bg-sand px-3 py-2 text-xs font-extrabold text-ink focus:border-mangrove focus:outline-none"
              >
                {regions.map((reg) => (
                  <option key={reg.region_id} value={reg.region_id}>
                    {reg.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <span
            data-testid="map-pin-count"
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border-2 border-gulf-mid/30 bg-gulf-light px-3 py-1 text-xs font-extrabold text-gulf-deep"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {filteredSightings.length} {filteredSightings.length === 1 ? 'pin' : 'pins'}
            </span>
          </span>
        </div>
      </header>

      <MapFilterBar
        habitat={habitat}
        onHabitatChange={setHabitat}
        category={category}
        onCategoryChange={setCategory}
        species={species}
        onSpeciesChange={setSpecies}
        speciesOptions={speciesOptions}
        visibleCount={filteredSightings.length}
        totalCount={allSightings.length}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={handleResetFilters}
        onFitToPins={handleFitToPins}
      />

      {(regionsError || error) && (
        <section
          role="alert"
          className="flex flex-col gap-3 rounded-2xl border-2 border-coral/40 bg-coral-light p-4 text-sm text-ink sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-coral" aria-hidden="true" />
            <div>
              <p className="font-extrabold text-coral">Unable to load sightings map</p>
              <p className="text-xs font-medium text-ink-muted">{error ?? regionsError}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              refetchRegions();
              refetchMap();
            }}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-coral px-4 py-2 text-xs font-extrabold text-white transition hover:bg-gulf-deep"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </section>
      )}

      <section
        aria-label={`${regionDisplayName} interactive sightings map`}
        className="relative overflow-hidden rounded-2xl border-2 border-border-coastal bg-surface shadow-sm"
      >
        <div
          className="h-[60vh] min-h-[420px] w-full sm:h-[65vh]"
          data-testid="sightings-map-viewport"
        >
          <MapContainer
            center={[viewport.centerLat, viewport.centerLng]}
            zoom={viewport.zoom}
            minZoom={MAP_MIN_ZOOM}
            maxZoom={MAP_MAX_ZOOM}
            scrollWheelZoom={true}
            className="h-full w-full z-0"
          >
            <BundledBaseMapLayer
              regionId={selectedRegionId}
              region={activeRegion}
              viewport={viewport}
            />
            <ClusteredSightingsLayer
              sightings={filteredSightings}
              selectedSightingId={selectedSightingId}
              viewport={viewport}
              fitNonce={fitNonce}
              onSelectSighting={handleSelectSighting}
            />
          </MapContainer>
        </div>

        {loading && (
          <div
            role="status"
            className="pointer-events-none absolute inset-x-4 top-4 z-[450] flex justify-center"
          >
            <span className="rounded-full border-2 border-border-coastal bg-surface/95 px-4 py-1.5 text-xs font-extrabold text-gulf-deep shadow-md">
              Loading your geo-tagged sightings…
            </span>
          </div>
        )}

        {showEmptyPrompt && (
          <div
            role="status"
            data-testid="map-empty-prompt"
            className="pointer-events-auto absolute inset-x-4 bottom-4 z-[450] mx-auto max-w-md rounded-2xl border-2 border-gulf-mid/30 bg-surface/95 p-4 text-center shadow-lg backdrop-blur-xs"
          >
            <p className="text-sm font-extrabold text-gulf-deep">
              No geo-tagged sightings in {regionDisplayName} yet
            </p>
            <p className="mt-1 text-xs font-medium text-ink-muted">
              Photos with EXIF GPS data or saved coordinates automatically appear as private pins
              on your map here.
            </p>
          </div>
        )}

        {showFilteredEmptyPrompt && (
          <div
            role="status"
            data-testid="map-filtered-empty-prompt"
            className="pointer-events-auto absolute inset-x-4 bottom-4 z-[450] mx-auto max-w-md rounded-2xl border-2 border-gulf-mid/30 bg-surface/95 p-4 text-center shadow-lg backdrop-blur-xs"
          >
            <p className="text-sm font-extrabold text-gulf-deep">
              No pins match your current filters
            </p>
            <p className="mt-1 text-xs font-medium text-ink-muted">
              Try switching habitat, wildlife category, or unlocked species.
            </p>
            <button
              type="button"
              onClick={handleResetFilters}
              className="mt-3 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-gulf-deep px-4 py-2 text-xs font-extrabold text-white transition hover:bg-mangrove"
            >
              Reset Filters
            </button>
          </div>
        )}
        {selectedSighting && (
          <SelectedSightingSheet
            sighting={selectedSighting}
            onClose={handleCloseSheet}
          />
        )}
      </section>

      {/* Category color legend for daylight clarity */}
      <section
        aria-label="Map marker legend"
        className="flex flex-wrap items-center gap-2 rounded-2xl border-2 border-border-coastal bg-surface px-4 py-3 shadow-sm"
      >
        <span className="text-xs font-extrabold uppercase tracking-wide text-ink-muted">
          Pin Legend:
        </span>
        {CATEGORY_ORDER.map((cat) => {
          const style = CATEGORY_MARKER_STYLES[cat];
          return (
            <span
              key={cat}
              className="inline-flex items-center gap-1.5 rounded-full border border-border-coastal bg-sand px-2.5 py-1 text-xs font-bold text-ink"
            >
              <span
                className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold text-white"
                style={{ backgroundColor: style.fill }}
                aria-hidden="true"
              >
                {style.shortCode}
              </span>
              <span>{CATEGORY_LABELS[cat]}</span>
            </span>
          );
        })}
      </section>
    </div>
  );
}
