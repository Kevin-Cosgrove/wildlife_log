import { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import { Loader2, LocateFixed, Map as MapIcon, MapPin, X } from 'lucide-react';
import { MapContainer, Marker, useMapEvents } from 'react-leaflet';
import type { RegionMetadata } from '../dex/types';
import { BundledBaseMapLayer } from './BundledBaseMapLayer';
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM, resolveRegionViewport } from './mapConfig';

export type LocationSource = 'exif' | 'gps' | 'manual' | 'none';

export interface SightingCoords {
  lat: number | null;
  lng: number | null;
}

export interface GeolocationProvider {
  getCurrentPosition: (
    success: PositionCallback,
    error?: PositionErrorCallback | null,
    options?: PositionOptions,
  ) => void;
}

export interface LocationPickerProps {
  regionId: string;
  region?: RegionMetadata | null;
  value: SightingCoords;
  source: LocationSource;
  emptyLabel?: string;
  idPrefix?: string;
  onChange: (next: SightingCoords, nextSource: Exclude<LocationSource, 'exif'>) => void;
  onValidationChange?: (hasError: boolean) => void;
  geolocationProvider?: GeolocationProvider | null;
}

function roundCoord(n: number): number {
  return Number(n.toFixed(6));
}

function formatCoord(n: number | null): string {
  return n === null ? '' : String(roundCoord(n));
}

const SOURCE_LABELS: Record<Exclude<LocationSource, 'none'>, string> = {
  exif: 'from photo EXIF',
  gps: 'from current location',
  manual: 'set manually',
};

const PICKER_PIN_ICON = L.divIcon({
  className: 'location-picker-pin-icon',
  iconSize: [28, 28],
  iconAnchor: [14, 14],
  html: `<span
    data-testid="location-picker-pin-marker"
    style="
      display:flex;
      align-items:center;
      justify-content:center;
      width:28px;
      height:28px;
      border-radius:9999px;
      background:#146b5c;
      color:#ffffff;
      border:3px solid #ffffff;
      box-shadow:0 2px 8px rgba(11,59,82,0.45);
      font-weight:800;
      font-size:12px;
      line-height:1;
    "
  >&#9679;</span>`,
});

function MapClickHandler({ onPick }: { onPick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(event) {
      onPick(roundCoord(event.latlng.lat), roundCoord(event.latlng.lng));
    },
  });
  return null;
}

function validateCoordinateStrings(
  latStr: string,
  lngStr: string,
): { error: string | null; coords: SightingCoords | null } {
  const latTrim = latStr.trim();
  const lngTrim = lngStr.trim();

  if (!latTrim && !lngTrim) {
    return { error: null, coords: { lat: null, lng: null } };
  }
  if (!latTrim || !lngTrim) {
    return {
      error: 'Enter both latitude and longitude, or leave both blank.',
      coords: null,
    };
  }

  const lat = Number(latTrim);
  const lng = Number(lngTrim);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return {
      error: 'Latitude and longitude must be valid numbers.',
      coords: null,
    };
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return {
      error: 'Latitude must be between -90 and 90 and longitude between -180 and 180.',
      coords: null,
    };
  }

  return {
    error: null,
    coords: { lat: roundCoord(lat), lng: roundCoord(lng) },
  };
}

export function LocationPicker({
  regionId,
  region,
  value,
  source,
  emptyLabel = 'No GPS found in photo (optional)',
  idPrefix = 'sighting-pin',
  onChange,
  onValidationChange,
  geolocationProvider,
}: LocationPickerProps) {
  const [mapOpen, setMapOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [latText, setLatText] = useState<string>(() => formatCoord(value.lat));
  const [lngText, setLngText] = useState<string>(() => formatCoord(value.lng));
  const [validationError, setValidationError] = useState<string | null>(null);

  // Sync text inputs when parent value updates externally (e.g., EXIF init, clear, or edit reset)
  useEffect(() => {
    setLatText(formatCoord(value.lat));
    setLngText(formatCoord(value.lng));
    setValidationError(null);
    onValidationChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value.lat, value.lng]);

  const viewport = useMemo(() => resolveRegionViewport(region), [region]);
  const hasPin = value.lat !== null && value.lng !== null;

  const initialMapCenter: [number, number] = hasPin
    ? [value.lat as number, value.lng as number]
    : [viewport.centerLat, viewport.centerLng];
  const initialMapZoom = hasPin
    ? Math.min(MAP_MAX_ZOOM, Math.max(viewport.zoom, 10))
    : viewport.zoom;

  const applyValidationResult = (nextLatText: string, nextLngText: string) => {
    setLatText(nextLatText);
    setLngText(nextLngText);
    setGeoError(null);

    const { error, coords } = validateCoordinateStrings(nextLatText, nextLngText);
    setValidationError(error);
    onValidationChange?.(error !== null);

    if (coords) {
      if (coords.lat === null && coords.lng === null) {
        onChange(coords, 'none');
      } else {
        onChange(coords, 'manual');
      }
    }
  };

  const handleUseCurrentLocation = () => {
    const provider =
      geolocationProvider !== undefined
        ? geolocationProvider
        : typeof navigator !== 'undefined' && navigator.geolocation
          ? navigator.geolocation
          : null;

    if (!provider) {
      setGeoError('Location services are unavailable in this browser. Pick a spot on the map or enter coordinates.');
      return;
    }

    setLocating(true);
    setGeoError(null);

    provider.getCurrentPosition(
      (position) => {
        const lat = roundCoord(position.coords.latitude);
        const lng = roundCoord(position.coords.longitude);
        setLocating(false);
        setValidationError(null);
        onValidationChange?.(false);
        setLatText(String(lat));
        setLngText(String(lng));
        onChange({ lat, lng }, 'gps');
      },
      (err) => {
        setLocating(false);
        if (err.code === 1) {
          setGeoError('Location permission denied. You can still pick a spot on the map or enter coordinates.');
        } else if (err.code === 3) {
          setGeoError('Location request timed out. Try again or pick a spot on the map.');
        } else {
          setGeoError('Unable to get your current location. Pick a spot on the map or enter coordinates.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    );
  };

  const handleMapPick = (lat: number, lng: number) => {
    setGeoError(null);
    setValidationError(null);
    onValidationChange?.(false);
    setLatText(String(lat));
    setLngText(String(lng));
    onChange({ lat, lng }, 'manual');
  };

  const handleClearPin = () => {
    setGeoError(null);
    setValidationError(null);
    onValidationChange?.(false);
    setLatText('');
    setLngText('');
    onChange({ lat: null, lng: null }, 'none');
  };

  const latInputId = `${idPrefix}-lat`;
  const lngInputId = `${idPrefix}-lng`;

  return (
    <div
      data-testid="location-picker"
      className="space-y-3 rounded-xl border-2 border-border-coastal bg-sand/70 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        {hasPin ? (
          <span
            data-testid="location-picker-status"
            className="inline-flex items-center gap-1.5 rounded-full bg-mangrove-light px-2.5 py-1 text-xs font-extrabold text-mangrove"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Private pin: {(value.lat as number).toFixed(4)}, {(value.lng as number).toFixed(4)}
              {source !== 'none' ? ` (${SOURCE_LABELS[source]})` : ''}
            </span>
          </span>
        ) : (
          <span
            data-testid="location-picker-status"
            className="inline-flex items-center gap-1.5 rounded-full border border-border-coastal bg-surface px-2.5 py-1 text-xs font-bold text-ink-muted"
          >
            <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{emptyLabel}</span>
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={handleUseCurrentLocation}
          disabled={locating}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border-2 border-gulf-deep bg-gulf-light px-3.5 py-2 text-xs font-extrabold text-gulf-deep transition hover:bg-gulf-deep hover:text-white disabled:opacity-60"
        >
          {locating ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <LocateFixed className="h-4 w-4" aria-hidden="true" />
          )}
          <span>{locating ? 'Locating…' : 'Use Current Location'}</span>
        </button>

        <button
          type="button"
          onClick={() => setMapOpen((prev) => !prev)}
          aria-expanded={mapOpen}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border-2 border-border-coastal bg-surface px-3.5 py-2 text-xs font-extrabold text-ink transition hover:border-gulf-deep"
        >
          <MapIcon className="h-4 w-4 text-gulf-deep" aria-hidden="true" />
          <span>{mapOpen ? 'Hide Map' : 'Pick on Map'}</span>
        </button>

        {hasPin && (
          <button
            type="button"
            onClick={handleClearPin}
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-border-coastal bg-surface px-3 py-2 text-xs font-bold text-coral transition hover:border-coral"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Clear Pin</span>
          </button>
        )}
      </div>

      {geoError && (
        <p role="alert" className="text-xs font-semibold text-coral">
          {geoError}
        </p>
      )}

      {mapOpen && (
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold text-ink-muted">
            Tap anywhere on the map to place or move your private pin (works offline).
          </p>
          <div
            data-testid="location-picker-map"
            className="h-[240px] w-full overflow-hidden rounded-xl border-2 border-border-coastal"
          >
            <MapContainer
              center={initialMapCenter}
              zoom={initialMapZoom}
              minZoom={MAP_MIN_ZOOM}
              maxZoom={MAP_MAX_ZOOM}
              scrollWheelZoom={true}
              className="h-full w-full z-0"
            >
              <BundledBaseMapLayer
                regionId={regionId}
                region={region}
                viewport={viewport}
              />
              <MapClickHandler onPick={handleMapPick} />
              {hasPin && (
                <Marker
                  position={[value.lat as number, value.lng as number]}
                  icon={PICKER_PIN_ICON}
                />
              )}
            </MapContainer>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div>
          <label
            htmlFor={latInputId}
            className="block text-[11px] font-extrabold uppercase tracking-wide text-ink-muted"
          >
            Latitude (optional)
          </label>
          <input
            id={latInputId}
            type="text"
            inputMode="decimal"
            value={latText}
            placeholder="e.g., 26.5629"
            onChange={(e) => applyValidationResult(e.target.value, lngText)}
            className="mt-1 min-h-[40px] w-full rounded-xl border-2 border-border-coastal bg-surface px-3 py-1.5 text-xs font-semibold text-ink focus:border-mangrove focus:outline-none"
          />
        </div>
        <div>
          <label
            htmlFor={lngInputId}
            className="block text-[11px] font-extrabold uppercase tracking-wide text-ink-muted"
          >
            Longitude (optional)
          </label>
          <input
            id={lngInputId}
            type="text"
            inputMode="decimal"
            value={lngText}
            placeholder="e.g., -81.9495"
            onChange={(e) => applyValidationResult(latText, e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border-2 border-border-coastal bg-surface px-3 py-1.5 text-xs font-semibold text-ink focus:border-mangrove focus:outline-none"
          />
        </div>
      </div>

      {validationError && (
        <p role="alert" data-testid="location-picker-error" className="text-xs font-semibold text-coral">
          {validationError}
        </p>
      )}
    </div>
  );
}
