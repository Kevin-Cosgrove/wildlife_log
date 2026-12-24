import type { GeoJsonObject } from 'geojson';
import type { RegionMetadata, WildlifeCategory } from '../dex/types';
import swflBasemapJson from './data/swfl-basemap.json';
import type { MapViewport } from './types';

/** Zoom bounds tailored for self-contained regional vector geometry (no street-level tiles). */
export const MAP_MIN_ZOOM = 7;
export const MAP_MAX_ZOOM = 13;

/** Public-domain data provenance notice rendered in Leaflet's attribution control. */
export const MAP_DATA_ATTRIBUTION =
  'Coastline: US Census Bureau Cartographic Boundary (public domain)';

/** High-contrast Coastal Field-Dex palette for offline bundled basemap layers. */
export const BASEMAP_PALETTE = {
  ocean: '#cfe6f0',
  land: '#e8efe9',
  landCore: '#e3ede5',
  shoreline: '#4a7c8c',
  water: '#cfe6f0',
  boundary: '#8ca6ad',
  graticule: '#135a78',
  fallbackBounds: '#135a78',
} as const;

export interface MapLandmark {
  id: string;
  label: string;
  lat: number;
  lng: number;
  kind: 'city' | 'island' | 'water';
}

export interface RegionBaseMapConfig {
  regionId: string;
  geoJson: GeoJsonObject;
  landmarks: readonly MapLandmark[];
  attribution: string;
}

export const SWFL_LANDMARKS: readonly MapLandmark[] = [
  { id: 'fort-myers', label: 'Fort Myers', lat: 26.6406, lng: -81.8723, kind: 'city' },
  { id: 'cape-coral', label: 'Cape Coral', lat: 26.5629, lng: -81.9495, kind: 'city' },
  { id: 'punta-gorda', label: 'Punta Gorda', lat: 26.9298, lng: -82.0454, kind: 'city' },
  { id: 'naples', label: 'Naples', lat: 26.142, lng: -81.7948, kind: 'city' },
  { id: 'pine-island', label: 'Pine Island', lat: 26.625, lng: -82.125, kind: 'island' },
  { id: 'sanibel', label: 'Sanibel Island', lat: 26.445, lng: -82.085, kind: 'island' },
  { id: 'captiva', label: 'Captiva', lat: 26.525, lng: -82.192, kind: 'island' },
  { id: 'marco-island', label: 'Marco Island', lat: 25.9412, lng: -81.7184, kind: 'island' },
  { id: 'gasparilla', label: 'Gasparilla Island', lat: 26.753, lng: -82.263, kind: 'island' },
  { id: 'charlotte-harbor', label: 'Charlotte Harbor', lat: 26.82, lng: -82.13, kind: 'water' },
  { id: 'pine-island-sound', label: 'Pine Island Sound', lat: 26.59, lng: -82.19, kind: 'water' },
  { id: 'estero-bay', label: 'Estero Bay', lat: 26.41, lng: -81.86, kind: 'water' },
  { id: 'gulf-of-mexico', label: 'Gulf of Mexico', lat: 26.4, lng: -82.58, kind: 'water' },
];

/**
 * Registry mapping region_id to self-contained bundled vector basemap geometry.
 * Regions without an entry fall back to a coastal graticule and bounding outline.
 */
export const REGION_BASEMAPS: Record<string, RegionBaseMapConfig> = {
  swfl: {
    regionId: 'swfl',
    geoJson: swflBasemapJson as unknown as GeoJsonObject,
    landmarks: SWFL_LANDMARKS,
    attribution: MAP_DATA_ATTRIBUTION,
  },
};

/** Default Southwest Florida viewport (Fort Myers / Sanibel / Charlotte Harbor). */
export const DEFAULT_SWFL_VIEWPORT: MapViewport = {
  centerLat: 26.52,
  centerLng: -81.95,
  zoom: 10,
};

export interface CategoryMarkerStyle {
  fill: string;
  ring: string;
  text: string;
  badgeBg: string;
  badgeText: string;
  shortCode: string;
}

/** High-contrast daylight-readable marker palette for each wildlife category. */
export const CATEGORY_MARKER_STYLES: Record<WildlifeCategory, CategoryMarkerStyle> = {
  fish: {
    fill: '#0b5d8f',
    ring: '#ffffff',
    text: '#ffffff',
    badgeBg: 'bg-[#0b5d8f]',
    badgeText: 'text-white',
    shortCode: 'F',
  },
  reptile_amphibian: {
    fill: '#146b5c',
    ring: '#ffffff',
    text: '#ffffff',
    badgeBg: 'bg-[#146b5c]',
    badgeText: 'text-white',
    shortCode: 'R',
  },
  mammal: {
    fill: '#9a4319',
    ring: '#ffffff',
    text: '#ffffff',
    badgeBg: 'bg-[#9a4319]',
    badgeText: 'text-white',
    shortCode: 'M',
  },
  bird: {
    fill: '#6b3fa0',
    ring: '#ffffff',
    text: '#ffffff',
    badgeBg: 'bg-[#6b3fa0]',
    badgeText: 'text-white',
    shortCode: 'B',
  },
  invertebrate: {
    fill: '#c84b28',
    ring: '#ffffff',
    text: '#ffffff',
    badgeBg: 'bg-[#c84b28]',
    badgeText: 'text-white',
    shortCode: 'I',
  },
};

export function resolveRegionViewport(region: RegionMetadata | null | undefined): MapViewport {
  if (
    region &&
    typeof region.center_lat === 'number' &&
    Number.isFinite(region.center_lat) &&
    typeof region.center_lng === 'number' &&
    Number.isFinite(region.center_lng)
  ) {
    const rawZoom =
      typeof region.default_zoom === 'number' && Number.isFinite(region.default_zoom)
        ? region.default_zoom
        : DEFAULT_SWFL_VIEWPORT.zoom;
    const zoom = Math.min(MAP_MAX_ZOOM, Math.max(MAP_MIN_ZOOM, rawZoom));
    return {
      centerLat: region.center_lat,
      centerLng: region.center_lng,
      zoom,
    };
  }
  return DEFAULT_SWFL_VIEWPORT;
}
