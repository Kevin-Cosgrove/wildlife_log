import type { RegionMetadata, WildlifeCategory } from '../dex/types';
import type { MapViewport } from './types';

/**
 * CartoDB Voyager raster tiles (high-contrast coastal water/land rendering, no API key required).
 * Isolated in a single constant so the tile provider can be swapped effortlessly if needed.
 */
export const MAP_TILE_URL =
  'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';

export const MAP_TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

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
    const zoom =
      typeof region.default_zoom === 'number' && Number.isFinite(region.default_zoom)
        ? region.default_zoom
        : DEFAULT_SWFL_VIEWPORT.zoom;
    return {
      centerLat: region.center_lat,
      centerLng: region.center_lng,
      zoom,
    };
  }
  return DEFAULT_SWFL_VIEWPORT;
}
