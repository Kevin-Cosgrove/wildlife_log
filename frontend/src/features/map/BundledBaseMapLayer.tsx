import { useEffect } from 'react';
import type { Feature } from 'geojson';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { RegionBounds, RegionMetadata } from '../dex/types';
import {
  BASEMAP_PALETTE,
  REGION_BASEMAPS,
  type MapLandmark,
} from './mapConfig';
import type { MapViewport } from './types';

export interface BundledBaseMapLayerProps {
  regionId: string;
  region?: RegionMetadata | null;
  viewport: MapViewport;
}

const LAND_PANE = 'basemap-land';
const LABEL_PANE = 'basemap-label';

const FALLBACK_BOUNDS_PAD_DEG = 1.5;
const BUNDLED_GRATICULE_PAD_DEG = 0.75;
const GRATICULE_STEP_DEG = 0.25;

function ensurePane(map: L.Map, name: string, zIndex: number): void {
  const existing = map.getPane(name);
  if (existing) {
    existing.style.zIndex = String(zIndex);
    existing.style.pointerEvents = 'none';
    return;
  }
  const pane = map.createPane(name);
  pane.style.zIndex = String(zIndex);
  pane.style.pointerEvents = 'none';
}

function resolveGridBounds(
  bounds: RegionBounds | undefined,
  viewport: MapViewport,
  padDeg: number,
): RegionBounds {
  if (
    bounds &&
    Number.isFinite(bounds.north) &&
    Number.isFinite(bounds.south) &&
    Number.isFinite(bounds.east) &&
    Number.isFinite(bounds.west) &&
    bounds.north > bounds.south &&
    bounds.east > bounds.west
  ) {
    return {
      north: bounds.north + padDeg,
      south: bounds.south - padDeg,
      east: bounds.east + padDeg,
      west: bounds.west - padDeg,
    };
  }
  return {
    north: viewport.centerLat + padDeg,
    south: viewport.centerLat - padDeg,
    east: viewport.centerLng + padDeg,
    west: viewport.centerLng - padDeg,
  };
}

function buildGraticuleLayer(bounds: RegionBounds, pane: string): L.LayerGroup {
  const group = L.layerGroup();
  const style: L.PolylineOptions = {
    color: BASEMAP_PALETTE.graticule,
    opacity: 0.14,
    weight: 1,
    interactive: false,
    pane,
  };

  const startLat = Math.floor(bounds.south / GRATICULE_STEP_DEG) * GRATICULE_STEP_DEG;
  const endLat = Math.ceil(bounds.north / GRATICULE_STEP_DEG) * GRATICULE_STEP_DEG;
  for (let lat = startLat; lat <= endLat + 1e-6; lat += GRATICULE_STEP_DEG) {
    group.addLayer(
      L.polyline(
        [
          [lat, bounds.west],
          [lat, bounds.east],
        ],
        style,
      ),
    );
  }

  const startLng = Math.floor(bounds.west / GRATICULE_STEP_DEG) * GRATICULE_STEP_DEG;
  const endLng = Math.ceil(bounds.east / GRATICULE_STEP_DEG) * GRATICULE_STEP_DEG;
  for (let lng = startLng; lng <= endLng + 1e-6; lng += GRATICULE_STEP_DEG) {
    group.addLayer(
      L.polyline(
        [
          [bounds.south, lng],
          [bounds.north, lng],
        ],
        style,
      ),
    );
  }

  return group;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function buildLandmarkMarker(landmark: MapLandmark, pane: string): L.Marker {
  return L.marker([landmark.lat, landmark.lng], {
    pane,
    interactive: false,
    keyboard: false,
    icon: L.divIcon({
      className: `coastal-map-label coastal-map-label--${landmark.kind}`,
      iconSize: [0, 0],
      html: `<span data-landmark-id="${escapeHtml(landmark.id)}">${escapeHtml(landmark.label)}</span>`,
    }),
  });
}

function styleGeoJsonFeature(feature: Feature | undefined): L.PathOptions {
  const props = (feature?.properties ?? {}) as { kind?: string; core?: boolean };
  if (props.kind === 'water') {
    return {
      fillColor: BASEMAP_PALETTE.water,
      fillOpacity: 1,
      color: BASEMAP_PALETTE.shoreline,
      weight: 1,
      opacity: 0.7,
      interactive: false,
    };
  }
  if (props.kind === 'boundary') {
    return {
      color: BASEMAP_PALETTE.boundary,
      weight: 1,
      opacity: 0.55,
      dashArray: '4 4',
      fill: false,
      interactive: false,
    };
  }
  return {
    fillColor: props.core ? BASEMAP_PALETTE.landCore : BASEMAP_PALETTE.land,
    fillOpacity: 1,
    color: BASEMAP_PALETTE.shoreline,
    weight: props.core ? 1.25 : 1,
    opacity: props.core ? 0.85 : 0.5,
    interactive: false,
  };
}

export function BundledBaseMapLayer({
  regionId,
  region,
  viewport,
}: BundledBaseMapLayerProps) {
  const map = useMap();

  useEffect(() => {
    ensurePane(map, LAND_PANE, 200);
    ensurePane(map, LABEL_PANE, 350);

    const container = map.getContainer();
    const basemap = REGION_BASEMAPS[regionId];
    const layerGroup = L.layerGroup();

    const gridBounds = resolveGridBounds(
      region?.bounds,
      viewport,
      basemap ? BUNDLED_GRATICULE_PAD_DEG : FALLBACK_BOUNDS_PAD_DEG,
    );

    // Draw subtle coastal lat/lng grid first so it sits cleanly over open water
    layerGroup.addLayer(buildGraticuleLayer(gridBounds, LAND_PANE));

    let addedAttribution: string | null = null;

    if (basemap) {
      container.setAttribute('data-basemap-mode', 'bundled');
      container.setAttribute('data-basemap-region', regionId);

      const geoLayer = L.geoJSON(basemap.geoJson, {
        pane: LAND_PANE,
        interactive: false,
        style: styleGeoJsonFeature,
      });
      layerGroup.addLayer(geoLayer);

      for (const landmark of basemap.landmarks) {
        layerGroup.addLayer(buildLandmarkMarker(landmark, LABEL_PANE));
      }

      if (map.attributionControl && basemap.attribution) {
        map.attributionControl.addAttribution(basemap.attribution);
        addedAttribution = basemap.attribution;
      }
    } else {
      container.setAttribute('data-basemap-mode', 'fallback');
      container.setAttribute('data-basemap-region', regionId);

      if (region?.bounds) {
        const { south, west, north, east } = region.bounds;
        const rect = L.rectangle(
          [
            [south, west],
            [north, east],
          ],
          {
            pane: LAND_PANE,
            interactive: false,
            color: BASEMAP_PALETTE.fallbackBounds,
            weight: 1.5,
            opacity: 0.7,
            dashArray: '6 5',
            fillColor: BASEMAP_PALETTE.land,
            fillOpacity: 0.18,
          },
        );
        layerGroup.addLayer(rect);
      }

      if (map.attributionControl) {
        const note = 'Self-contained regional grid';
        map.attributionControl.addAttribution(note);
        addedAttribution = note;
      }
    }

    layerGroup.addTo(map);

    return () => {
      map.removeLayer(layerGroup);
      if (addedAttribution && map.attributionControl) {
        map.attributionControl.removeAttribution(addedAttribution);
      }
    };
  }, [map, regionId, region?.bounds, viewport.centerLat, viewport.centerLng]);

  return null;
}
