import { useEffect } from 'react';
import L from 'leaflet';
import { MarkerClusterGroup } from 'leaflet.markercluster';
import { useMap } from 'react-leaflet';
import { CATEGORY_LABELS } from '../dex/labels';
import { CATEGORY_MARKER_STYLES } from './mapConfig';
import type { MapSighting, MapViewport } from './types';

export interface ClusteredSightingsLayerProps {
  sightings: MapSighting[];
  selectedSightingId: string | null;
  viewport: MapViewport;
  fitNonce?: number;
  onSelectSighting?: (sighting: MapSighting) => void;
}

export function createCategoryMarkerIcon(
  sighting: MapSighting,
  isSelected: boolean,
): L.DivIcon {
  const style = CATEGORY_MARKER_STYLES[sighting.category] ?? CATEGORY_MARKER_STYLES.fish;
  const size = isSelected ? 38 : 30;
  const borderWidth = isSelected ? 3.5 : 2.5;
  const shadow = isSelected
    ? '0 0 0 4px rgba(11,59,82,0.32), 0 4px 10px rgba(0,0,0,0.35)'
    : '0 2px 6px rgba(0,0,0,0.35)';

  return L.divIcon({
    className: 'wildlife-pin-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<span
      data-sighting-id="${sighting.sighting_id}"
      data-category="${sighting.category}"
      data-selected="${isSelected ? 'true' : 'false'}"
      style="
        display:flex;
        align-items:center;
        justify-content:center;
        width:${size}px;
        height:${size}px;
        border-radius:9999px;
        background:${style.fill};
        color:${style.text};
        border:${borderWidth}px solid ${style.ring};
        box-shadow:${shadow};
        font-weight:800;
        font-size:${isSelected ? 14 : 12}px;
        line-height:1;
        transition:transform 120ms ease;
      "
    >${style.shortCode}</span>`,
  });
}

function createClusterIcon(cluster: { getChildCount: () => number }): L.DivIcon {
  const count = cluster.getChildCount();
  const size = count >= 25 ? 46 : count >= 10 ? 40 : 34;

  return L.divIcon({
    className: 'wildlife-cluster-icon',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html: `<span
      data-cluster-count="${count}"
      style="
        display:flex;
        align-items:center;
        justify-content:center;
        width:${size}px;
        height:${size}px;
        border-radius:9999px;
        background:#0b3b52;
        color:#ffffff;
        border:3px solid #ffffff;
        box-shadow:0 3px 10px rgba(11,59,82,0.4);
        font-weight:800;
        font-size:13px;
        line-height:1;
      "
    >${count}</span>`,
  });
}

export function ClusteredSightingsLayer({
  sightings,
  selectedSightingId,
  viewport,
  fitNonce = 0,
  onSelectSighting,
}: ClusteredSightingsLayerProps) {
  const map = useMap();

  // Keep map centered on active region viewport when region changes
  useEffect(() => {
    map.setView([viewport.centerLat, viewport.centerLng], viewport.zoom, { animate: false });
  }, [map, viewport.centerLat, viewport.centerLng, viewport.zoom]);

  // Fit bounds to visible pins when user triggers "Fit to My Pins"
  useEffect(() => {
    if (fitNonce <= 0 || sightings.length === 0) return;

    if (sightings.length === 1) {
      map.setView([sightings[0].lat, sightings[0].lng], 13, { animate: true });
      return;
    }

    const bounds = L.latLngBounds(sightings.map((s) => [s.lat, s.lng] as [number, number]));
    map.fitBounds(bounds, {
      padding: [44, 44],
      maxZoom: 15,
      animate: true,
    });
  }, [fitNonce, map, sightings]);

  // Mount clustered markers with spiderfy support for overlapping coordinates
  useEffect(() => {
    const clusterGroup = new MarkerClusterGroup({
      maxClusterRadius: 48,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      zoomToBoundsOnClick: true,
      removeOutsideVisibleBounds: false,
      animate: false,
      iconCreateFunction: (cluster) => createClusterIcon(cluster),
    });

    const markers: L.Marker[] = sightings.map((sighting) => {
      const isSelected = sighting.sighting_id === selectedSightingId;
      const categoryLabel = CATEGORY_LABELS[sighting.category] ?? sighting.category;
      const marker = L.marker([sighting.lat, sighting.lng], {
        icon: createCategoryMarkerIcon(sighting, isSelected),
        title: `${sighting.common_name} (${categoryLabel})`,
        alt: `${sighting.common_name} sighting pin`,
        keyboard: true,
      });

      marker.on('click', (event) => {
        L.DomEvent.stopPropagation(event);
        onSelectSighting?.(sighting);
      });

      return marker;
    });

    if (markers.length > 0) {
      clusterGroup.addLayers(markers);
    }

    const clusterLayer = clusterGroup as unknown as L.Layer;
    map.addLayer(clusterLayer);

    return () => {
      map.removeLayer(clusterLayer);
    };
  }, [map, sightings, selectedSightingId, onSelectSighting]);

  return null;
}
