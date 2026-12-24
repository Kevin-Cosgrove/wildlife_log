import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import type { AuthClient } from '../../lib/cognito';
import type { RegionsResponse } from '../dex/types';
import { SightingsMapPage } from './SightingsMapPage';
import { extractUnlockedSpeciesOptions, filterMapSightings } from './filtering';
import { MAP_DATA_ATTRIBUTION, REGION_BASEMAPS } from './mapConfig';
import type { MapSighting, SightingsMapResponse } from './types';

function createAuthClient(): AuthClient {
  return {
    getCurrentSession: vi.fn().mockResolvedValue({
      idToken: 'jwt-token',
      accessToken: 'access-token',
      userId: 'user-a',
      email: 'angler@example.com',
    }),
    signIn: vi.fn(),
    completeNewPassword: vi.fn(),
    forgotPassword: vi.fn(),
    confirmForgotPassword: vi.fn(),
    signOut: vi.fn(),
  };
}

const SWFL_REGIONS_RESPONSE: RegionsResponse = {
  default_region_id: 'swfl',
  regions: [
    {
      region_id: 'swfl',
      display_name: 'Southwest Florida',
      center_lat: 26.52,
      center_lng: -81.95,
      default_zoom: 10,
      bounds: { north: 27.1, south: 25.8, east: -81.2, west: -82.45 },
      is_active: true,
    },
  ],
};

export const SAMPLE_MAP_SIGHTINGS: MapSighting[] = [
  {
    sighting_id: 'sight-snook-1',
    region_id: 'swfl',
    scientific_name: 'centropomus-undecimalis',
    scientific_display_name: 'Centropomus undecimalis',
    common_name: 'Common Snook',
    dex_number: 1,
    is_bonus: false,
    category: 'fish',
    habitat_type: 'water',
    observed_at: '2026-04-12T13:30:00+00:00',
    location_label: 'Pine Island Sound',
    lat: 26.6215,
    lng: -82.1422,
    notes: 'Caught on live pilchard near mangrove point.',
    thumbnail_url: 'https://example.com/thumbs/snook-1.jpg',
  },
  {
    sighting_id: 'sight-tortoise-1',
    region_id: 'swfl',
    scientific_name: 'gopherus-polyphemus',
    scientific_display_name: 'Gopherus polyphemus',
    common_name: 'Gopher Tortoise',
    dex_number: 14,
    is_bonus: false,
    category: 'reptile_amphibian',
    habitat_type: 'land',
    observed_at: '2026-04-11T10:15:00+00:00',
    location_label: 'Estero Scrub Preserve',
    lat: 26.4381,
    lng: -81.8067,
    notes: 'Safely relocated off trail.',
    thumbnail_url: 'https://example.com/thumbs/tortoise-1.jpg',
  },
  {
    sighting_id: 'sight-osprey-1',
    region_id: 'swfl',
    scientific_name: 'pandion-haliaetus',
    scientific_display_name: 'Pandion haliaetus',
    common_name: 'Osprey',
    dex_number: 31,
    is_bonus: false,
    category: 'bird',
    habitat_type: 'both',
    observed_at: '2026-04-10T08:00:00+00:00',
    location_label: 'Sanibel Causeway',
    lat: 26.4735,
    lng: -82.0365,
    notes: 'Diving over channel markers.',
    thumbnail_url: 'https://example.com/thumbs/osprey-1.jpg',
  },
];

function renderMapPage(mapResponse: SightingsMapResponse) {
  const authClient = createAuthClient();
  const verifySession = vi.fn().mockResolvedValue({
    user_id: 'user-a',
    email: 'angler@example.com',
  });
  const regionsFetcher = vi.fn().mockResolvedValue(SWFL_REGIONS_RESPONSE);
  const mapFetcher = vi.fn().mockResolvedValue(mapResponse);

  const utils = render(
    <AuthProvider authClient={authClient} verifySession={verifySession}>
      <MemoryRouter initialEntries={['/map']}>
        <Routes>
          <Route
            path="/map"
            element={
              <SightingsMapPage regionsFetcher={regionsFetcher} mapFetcher={mapFetcher} />
            }
          />
          <Route
            path="/regions/:regionId/species/:scientificName"
            element={<div data-testid="species-detail-route">Species Detail Destination</div>}
          />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );

  return { ...utils, regionsFetcher, mapFetcher };
}

describe('SightingsMapPage', () => {
  it('renders centered on Southwest Florida with bundled offline basemap and category-colored pins', async () => {
    const { container, mapFetcher } = renderMapPage({
      region_id: 'swfl',
      region: SWFL_REGIONS_RESPONSE.regions[0],
      count: SAMPLE_MAP_SIGHTINGS.length,
      sightings: SAMPLE_MAP_SIGHTINGS,
    });

    expect(
      await screen.findByRole('heading', { name: /Private Sightings Map/i }),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(mapFetcher).toHaveBeenCalledWith('swfl', 'jwt-token');
    });

    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('3 pins');
    expect(screen.queryByTestId('map-empty-prompt')).not.toBeInTheDocument();

    // Leaflet map container renders bundled geometry with zero external tile layers
    const mapContainer = container.querySelector('.leaflet-container');
    expect(mapContainer).toBeTruthy();
    expect(mapContainer?.getAttribute('data-basemap-mode')).toBe('bundled');
    expect(REGION_BASEMAPS.swfl).toBeTruthy();
    expect(MAP_DATA_ATTRIBUTION).toContain('US Census Bureau');
    expect(container.querySelectorAll('.leaflet-tile')).toHaveLength(0);
    expect(container.innerHTML).not.toContain('basemaps.cartocdn.com');
    expect(
      container.querySelectorAll('.leaflet-basemap-land-pane path').length,
    ).toBeGreaterThan(20);
    expect(
      container.querySelector('[data-landmark-id="fort-myers"]'),
    ).toHaveTextContent('Fort Myers');

    // Verify pins or clusters rendered in Leaflet marker pane
    await waitFor(() => {
      const renderedPins = container.querySelectorAll('[data-sighting-id]');
      const renderedClusters = container.querySelectorAll('[data-cluster-count]');
      expect(renderedPins.length + renderedClusters.length).toBeGreaterThan(0);
    });

    // Legend displays all 5 wildlife categories
    const legend = screen.getByLabelText('Map marker legend');
    expect(within(legend).getByText('Fish')).toBeInTheDocument();
    expect(within(legend).getByText('Reptiles & Amphibians')).toBeInTheDocument();
    expect(within(legend).getByText('Mammals')).toBeInTheDocument();
    expect(within(legend).getByText('Birds')).toBeInTheDocument();
    expect(within(legend).getByText('Invertebrates')).toBeInTheDocument();
  });

  it('filters visible pins by habitat, category, and unlocked species client-side without extra API calls', async () => {
    const user = userEvent.setup();
    const { container, mapFetcher } = renderMapPage({
      region_id: 'swfl',
      region: SWFL_REGIONS_RESPONSE.regions[0],
      count: SAMPLE_MAP_SIGHTINGS.length,
      sightings: SAMPLE_MAP_SIGHTINGS,
    });

    await waitFor(() => {
      expect(mapFetcher).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('3 pins');
    expect(screen.getByTestId('map-filter-summary')).toHaveTextContent('Showing 3 of 3 pins');

    // Filter by category: Fish -> only Common Snook remains
    const categoryGroup = screen.getByRole('group', { name: /Filter map by wildlife category/i });
    await user.click(within(categoryGroup).getByRole('button', { name: 'Fish' }));

    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('1 pin');
    expect(screen.getByTestId('map-filter-summary')).toHaveTextContent('Showing 1 of 3 pins');
    await waitFor(() => {
      const pins = container.querySelectorAll('[data-sighting-id]');
      expect(pins).toHaveLength(1);
      expect(pins[0].getAttribute('data-sighting-id')).toBe('sight-snook-1');
    });

    // Reset category and filter by habitat: Land -> Gopher Tortoise (land) + Osprey (both)
    await user.click(within(categoryGroup).getByRole('button', { name: 'All Categories' }));
    const habitatGroup = screen.getByRole('group', { name: /Filter map by habitat/i });
    await user.click(within(habitatGroup).getByRole('button', { name: 'Land' }));
    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('2 pins');

    // Narrow further by unlocked species dropdown -> Gopher Tortoise only
    const speciesSelect = screen.getByLabelText(/Filter by unlocked species/i);
    await user.selectOptions(speciesSelect, 'gopherus-polyphemus');
    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('1 pin');
    await waitFor(() => {
      const pins = container.querySelectorAll('[data-sighting-id]');
      expect(pins).toHaveLength(1);
      expect(pins[0].getAttribute('data-sighting-id')).toBe('sight-tortoise-1');
    });

    // Click "Fit to My Pins" control (enabled while pins are visible)
    const fitBtn = screen.getByRole('button', { name: /Fit to My Pins/i });
    expect(fitBtn).toBeEnabled();
    await user.click(fitBtn);

    // Filter to combination with zero matches -> shows filtered empty state & disables Fit to My Pins
    await user.click(within(habitatGroup).getByRole('button', { name: 'Water' }));
    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('0 pins');
    expect(screen.getByTestId('map-filtered-empty-prompt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Fit to My Pins/i })).toBeDisabled();

    // Verify ZERO additional API calls occurred across all filter switches
    expect(mapFetcher).toHaveBeenCalledTimes(1);
  });

  it('opens SelectedSightingSheet when a pin is selected and dismisses cleanly', async () => {
    const user = userEvent.setup();
    const { container } = renderMapPage({
      region_id: 'swfl',
      region: SWFL_REGIONS_RESPONSE.regions[0],
      count: 1,
      sightings: [SAMPLE_MAP_SIGHTINGS[0]],
    });

    // Wait for Common Snook marker pin to mount
    let snookPin: Element | null = null;
    await waitFor(() => {
      snookPin = container.querySelector('[data-sighting-id="sight-snook-1"]');
      expect(snookPin).toBeTruthy();
    });

    // Click the pin (Leaflet listens on the .leaflet-marker-icon wrapper)
    const markerEl = snookPin!.closest('.leaflet-marker-icon') ?? snookPin!;
    await user.click(markerEl as HTMLElement);

    const sheet = await screen.findByTestId('selected-sighting-sheet');
    expect(within(sheet).getByText('Common Snook')).toBeInTheDocument();
    expect(within(sheet).getByText('Centropomus undecimalis')).toBeInTheDocument();
    expect(within(sheet).getByText('#001')).toBeInTheDocument();
    expect(within(sheet).getByText(/Apr 12, 2026/i)).toBeInTheDocument();
    expect(within(sheet).getByText('Pine Island Sound')).toBeInTheDocument();
    expect(
      within(sheet).getByText('Caught on live pilchard near mangrove point.'),
    ).toBeInTheDocument();

    const thumb = within(sheet).getByRole('img', { name: /Common Snook sighting thumbnail/i });
    expect(thumb).toHaveAttribute('src', 'https://example.com/thumbs/snook-1.jpg');

    const viewSpeciesLink = within(sheet).getByRole('link', { name: /View Species/i });
    expect(viewSpeciesLink).toHaveAttribute(
      'href',
      '/regions/swfl/species/centropomus-undecimalis',
    );

    // Dismissing the sheet hides it
    await user.click(within(sheet).getByRole('button', { name: /Close sighting details/i }));
    expect(screen.queryByTestId('selected-sighting-sheet')).not.toBeInTheDocument();
  });

  it('navigates to /regions/{region_id}/species/{scientific_name} via View Species action', async () => {
    const user = userEvent.setup();
    const { container } = renderMapPage({
      region_id: 'swfl',
      region: SWFL_REGIONS_RESPONSE.regions[0],
      count: 1,
      sightings: [SAMPLE_MAP_SIGHTINGS[0]],
    });

    let snookPin: Element | null = null;
    await waitFor(() => {
      snookPin = container.querySelector('[data-sighting-id="sight-snook-1"]');
      expect(snookPin).toBeTruthy();
    });

    const markerEl = snookPin!.closest('.leaflet-marker-icon') ?? snookPin!;
    await user.click(markerEl as HTMLElement);

    const sheet = await screen.findByTestId('selected-sighting-sheet');
    await user.click(within(sheet).getByRole('link', { name: /View Species/i }));

    expect(await screen.findByTestId('species-detail-route')).toBeInTheDocument();
  });

  it('renders the map with a clear non-blocking empty-state prompt when zero geo-tagged sightings exist', async () => {
    const { container } = renderMapPage({
      region_id: 'swfl',
      region: SWFL_REGIONS_RESPONSE.regions[0],
      count: 0,
      sightings: [],
    });

    expect(
      await screen.findByTestId('map-empty-prompt'),
    ).toBeInTheDocument();

    expect(screen.getByTestId('map-empty-prompt')).toHaveTextContent(
      /No geo-tagged sightings in Southwest Florida yet/i,
    );
    expect(screen.getByTestId('map-empty-prompt')).toHaveTextContent(
      /EXIF GPS/i,
    );
    expect(screen.getByTestId('map-pin-count')).toHaveTextContent('0 pins');
    expect(screen.getByRole('button', { name: /Fit to My Pins/i })).toBeDisabled();

    // Map still renders centered on the active region even with zero pins
    expect(container.querySelector('.leaflet-container')).toBeTruthy();
  });
});

describe('map filtering helpers', () => {
  it('filters sightings by habitat (including both), category, and species', () => {
    expect(
      filterMapSightings(SAMPLE_MAP_SIGHTINGS, {
        habitat: 'water',
        category: 'all',
        species: 'all',
      }).map((s) => s.sighting_id),
    ).toEqual(['sight-snook-1', 'sight-osprey-1']);

    expect(
      filterMapSightings(SAMPLE_MAP_SIGHTINGS, {
        habitat: 'all',
        category: 'reptile_amphibian',
        species: 'all',
      }).map((s) => s.sighting_id),
    ).toEqual(['sight-tortoise-1']);
  });

  it('extracts sorted unique unlocked species options with counts', () => {
    const duplicated = [...SAMPLE_MAP_SIGHTINGS, SAMPLE_MAP_SIGHTINGS[0]];
    const options = extractUnlockedSpeciesOptions(duplicated);
    expect(options).toEqual([
      {
        scientific_name: 'centropomus-undecimalis',
        common_name: 'Common Snook',
        dex_number: 1,
        is_bonus: false,
        count: 2,
      },
      {
        scientific_name: 'gopherus-polyphemus',
        common_name: 'Gopher Tortoise',
        dex_number: 14,
        is_bonus: false,
        count: 1,
      },
      {
        scientific_name: 'pandion-haliaetus',
        common_name: 'Osprey',
        dex_number: 31,
        is_bonus: false,
        count: 1,
      },
    ]);
  });
});
