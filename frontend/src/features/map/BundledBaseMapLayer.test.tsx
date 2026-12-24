import { render, waitFor } from '@testing-library/react';
import { MapContainer } from 'react-leaflet';
import { describe, expect, it } from 'vitest';
import type { RegionMetadata } from '../dex/types';
import { BundledBaseMapLayer } from './BundledBaseMapLayer';
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM, resolveRegionViewport } from './mapConfig';

const SWFL_REGION: RegionMetadata = {
  region_id: 'swfl',
  display_name: 'Southwest Florida',
  center_lat: 26.5629,
  center_lng: -81.9495,
  default_zoom: 9,
  bounds: { north: 27.65, south: 25.45, east: -80.85, west: -82.85 },
  is_active: true,
};

const KEYS_REGION_WITHOUT_BASEMAP: RegionMetadata = {
  region_id: 'demo-unbundled',
  display_name: 'Unbundled Test Region',
  center_lat: 29.5,
  center_lng: -85.0,
  default_zoom: 8,
  bounds: { north: 30.2, south: 28.8, east: -84.2, west: -85.8 },
  is_active: true,
};

describe('BundledBaseMapLayer', () => {
  it('renders bundled SWFL GeoJSON geometry, landmark labels, and zero external tiles', async () => {
    const viewport = resolveRegionViewport(SWFL_REGION);
    const { container } = render(
      <MapContainer
        center={[viewport.centerLat, viewport.centerLng]}
        zoom={viewport.zoom}
        minZoom={MAP_MIN_ZOOM}
        maxZoom={MAP_MAX_ZOOM}
      >
        <BundledBaseMapLayer regionId="swfl" region={SWFL_REGION} viewport={viewport} />
      </MapContainer>,
    );

    const mapEl = container.querySelector('.leaflet-container');
    expect(mapEl).toBeTruthy();

    await waitFor(() => {
      expect(mapEl?.getAttribute('data-basemap-mode')).toBe('bundled');
      expect(mapEl?.getAttribute('data-basemap-region')).toBe('swfl');
    });

    // Zero external raster tile elements
    expect(container.querySelectorAll('.leaflet-tile')).toHaveLength(0);

    // Bundled land/coastline SVG paths rendered inside the dedicated low-z pane
    const landPane = container.querySelector('.leaflet-basemap-land-pane');
    expect(landPane).toBeTruthy();
    expect(landPane?.querySelectorAll('path').length).toBeGreaterThan(20);

    // Landmark labels rendered in non-interactive pane below pins
    const labelPane = container.querySelector('.leaflet-basemap-label-pane');
    expect(labelPane).toBeTruthy();
    expect(labelPane?.querySelector('[data-landmark-id="fort-myers"]')).toHaveTextContent(
      'Fort Myers',
    );
    expect(labelPane?.querySelector('[data-landmark-id="sanibel"]')).toHaveTextContent(
      'Sanibel Island',
    );
    expect(labelPane?.querySelector('[data-landmark-id="charlotte-harbor"]')).toHaveTextContent(
      'Charlotte Harbor',
    );

    // Public-domain attribution present, no CARTO/OSM external tile links
    expect(container.textContent).toContain('US Census Bureau');
    expect(container.innerHTML).not.toContain('cartocdn.com');
  });

  it('renders a self-contained fallback coastal grid and bounding outline for regions without bundled geometry', async () => {
    const viewport = resolveRegionViewport(KEYS_REGION_WITHOUT_BASEMAP);
    const { container } = render(
      <MapContainer
        center={[viewport.centerLat, viewport.centerLng]}
        zoom={viewport.zoom}
        minZoom={MAP_MIN_ZOOM}
        maxZoom={MAP_MAX_ZOOM}
      >
        <BundledBaseMapLayer
          regionId={KEYS_REGION_WITHOUT_BASEMAP.region_id}
          region={KEYS_REGION_WITHOUT_BASEMAP}
          viewport={viewport}
        />
      </MapContainer>,
    );

    const mapEl = container.querySelector('.leaflet-container');
    await waitFor(() => {
      expect(mapEl?.getAttribute('data-basemap-mode')).toBe('fallback');
      expect(mapEl?.getAttribute('data-basemap-region')).toBe('demo-unbundled');
    });

    // Zero external raster tile elements
    expect(container.querySelectorAll('.leaflet-tile')).toHaveLength(0);

    // Graticule lines + region bounding outline rendered
    const landPane = container.querySelector('.leaflet-basemap-land-pane');
    expect(landPane).toBeTruthy();
    expect(landPane?.querySelectorAll('path').length).toBeGreaterThan(10);
  });

  it('clamps region zoom values to the configured min/max zoom bounds', () => {
    expect(
      resolveRegionViewport({
        ...SWFL_REGION,
        default_zoom: 18,
      }).zoom,
    ).toBe(MAP_MAX_ZOOM);

    expect(
      resolveRegionViewport({
        ...SWFL_REGION,
        default_zoom: 2,
      }).zoom,
    ).toBe(MAP_MIN_ZOOM);
  });
});
