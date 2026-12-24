import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import type { AuthClient } from '../../lib/cognito';
import { DexPage } from './DexPage';
import type { RegionalDexResponse, RegionsResponse } from './types';

function createSignedInClient(): AuthClient {
  return {
    getCurrentSession: vi.fn().mockResolvedValue({
      idToken: 'jwt-token',
      accessToken: 'access-token',
      userId: 'user-1',
      email: 'angler@example.com',
    }),
    signIn: vi.fn(),
    completeNewPassword: vi.fn(),
    forgotPassword: vi.fn(),
    confirmForgotPassword: vi.fn(),
    signOut: vi.fn(),
  };
}

const REGIONS_RESPONSE: RegionsResponse = {
  default_region_id: 'swfl',
  regions: [
    {
      region_id: 'swfl',
      display_name: 'Southwest Florida',
      center_lat: 26.5629,
      center_lng: -81.9495,
      default_zoom: 9,
      bounds: { north: 27.65, south: 25.45, east: -80.85, west: -82.85 },
      is_active: true,
      seeded_species_count: 4,
    },
    {
      region_id: 'texas-gulf',
      display_name: 'Texas Gulf Coast',
      center_lat: 27.8,
      center_lng: -97.4,
      default_zoom: 8,
      bounds: { north: 29.8, south: 25.9, east: -93.8, west: -97.8 },
      is_active: true,
      seeded_species_count: 1,
    },
  ],
};

const SWFL_DEX_RESPONSE: RegionalDexResponse = {
  region_id: 'swfl',
  region: REGIONS_RESPONSE.regions[0],
  summary: {
    total_seeded: 4,
    unlocked_seeded: 2,
    bonus_unlocked: 1,
    total_unlocked: 3,
    habitats: {
      land: { total: 2, unlocked: 1 },
      water: { total: 3, unlocked: 2 },
    },
    categories: {
      fish: { total: 2, unlocked: 1 },
      reptile_amphibian: { total: 1, unlocked: 1 },
      mammal: { total: 1, unlocked: 0 },
      bird: { total: 0, unlocked: 0 },
      invertebrate: { total: 0, unlocked: 0 },
    },
  },
  entries: [
    // Locked Common Snook slot (#001) — server strips name, only category & habitat exist
    {
      dex_number: 1,
      locked: true,
      category: 'fish',
      habitat_type: 'water',
      is_bonus: false,
    },
    // Unlocked Red Drum (#002)
    {
      dex_number: 2,
      locked: false,
      scientific_name: 'sciaenops-ocellatus',
      scientific_display_name: 'Sciaenops ocellatus',
      common_name: 'Red Drum',
      category: 'fish',
      habitat_type: 'water',
      native_status: 'native',
      sighting_count: 3,
      is_bonus: false,
      trophy_photo_url: 'https://example.com/red-drum.jpg',
    },
    // Unlocked Green Iguana (#067, habitat: both -> matches both Land and Water)
    {
      dex_number: 67,
      locked: false,
      scientific_name: 'iguana-iguana',
      scientific_display_name: 'Iguana iguana',
      common_name: 'Green Iguana',
      category: 'reptile_amphibian',
      habitat_type: 'both',
      native_status: 'invasive',
      sighting_count: 2,
      is_bonus: false,
      trophy_photo_url: 'https://example.com/iguana.jpg',
    },
    // Locked mammal (#078, habitat: land)
    {
      dex_number: 78,
      locked: true,
      category: 'mammal',
      habitat_type: 'land',
      is_bonus: false,
    },
    // Unlocked Bonus Discovery (#9001, fish, water)
    {
      dex_number: 9001,
      locked: false,
      scientific_name: 'manta-birostris',
      scientific_display_name: 'Manta birostris',
      common_name: 'Giant Manta Ray',
      category: 'fish',
      habitat_type: 'water',
      native_status: 'migratory',
      sighting_count: 1,
      is_bonus: true,
      trophy_photo_url: 'https://example.com/manta.jpg',
    },
  ],
};

const TEXAS_DEX_RESPONSE: RegionalDexResponse = {
  region_id: 'texas-gulf',
  region: REGIONS_RESPONSE.regions[1],
  summary: {
    total_seeded: 1,
    unlocked_seeded: 0,
    bonus_unlocked: 0,
    total_unlocked: 0,
    habitats: {
      land: { total: 0, unlocked: 0 },
      water: { total: 1, unlocked: 0 },
    },
    categories: {
      fish: { total: 1, unlocked: 0 },
      reptile_amphibian: { total: 0, unlocked: 0 },
      mammal: { total: 0, unlocked: 0 },
      bird: { total: 0, unlocked: 0 },
      invertebrate: { total: 0, unlocked: 0 },
    },
  },
  entries: [
    {
      dex_number: 10,
      locked: true,
      category: 'fish',
      habitat_type: 'water',
      is_bonus: false,
    },
  ],
};

function renderDexPage() {
  const verifySession = vi.fn().mockResolvedValue({
    user_id: 'user-1',
    email: 'angler@example.com',
  });
  const regionsFetcher = vi.fn().mockResolvedValue(REGIONS_RESPONSE);
  const dexFetcher = vi.fn().mockImplementation((regionId: string) =>
    Promise.resolve(regionId === 'texas-gulf' ? TEXAS_DEX_RESPONSE : SWFL_DEX_RESPONSE),
  );

  render(
    <AuthProvider authClient={createSignedInClient()} verifySession={verifySession}>
      <DexPage regionsFetcher={regionsFetcher} dexFetcher={dexFetcher} />
    </AuthProvider>,
  );

  return { regionsFetcher, dexFetcher };
}

describe('DexPage', () => {
  it('renders completion progress rings (overall, Water, Land) and bonus discovery count', async () => {
    renderDexPage();

    await screen.findByTestId('locked-dex-card-1');
    expect(
      screen.getByRole('heading', { name: /Southwest Florida Wildlife Dex/i }),
    ).toBeInTheDocument();

    const overall = screen.getByTestId('progress-ring-overall');
    expect(within(overall).getByText('2')).toBeInTheDocument();
    expect(within(overall).getByText('/ 4')).toBeInTheDocument();

    const water = screen.getByTestId('progress-ring-water');
    expect(within(water).getByText('2')).toBeInTheDocument();
    expect(within(water).getByText('/ 3')).toBeInTheDocument();

    const land = screen.getByTestId('progress-ring-land');
    expect(within(land).getByText('1')).toBeInTheDocument();
    expect(within(land).getByText('/ 2')).toBeInTheDocument();

    expect(screen.getByTestId('bonus-count-badge')).toHaveTextContent('+1 Bonus Discovery');
  });

  it('filters by habitat (Water/Land), category (Fish), and lock status while ordering by dex_number', async () => {
    const user = userEvent.setup();
    renderDexPage();

    await screen.findByTestId('locked-dex-card-1');

    const habitatGroup = screen.getByRole('group', { name: /Filter by habitat/i });
    const categoryGroup = screen.getByRole('group', { name: /Filter by wildlife category/i });
    const statusGroup = screen.getByRole('group', { name: /Filter by unlock status/i });

    // Select Water + Fish -> shows locked #001, unlocked #002, and bonus #9001
    await user.click(within(habitatGroup).getByRole('button', { name: 'Water' }));
    await user.click(within(categoryGroup).getByRole('button', { name: 'Fish' }));

    expect(screen.getByTestId('locked-dex-card-1')).toBeInTheDocument();
    expect(screen.getByTestId('unlocked-dex-card-2')).toBeInTheDocument();
    expect(screen.getByTestId('unlocked-dex-card-9001')).toBeInTheDocument();
    expect(screen.queryByTestId('unlocked-dex-card-67')).not.toBeInTheDocument();
    expect(screen.queryByTestId('locked-dex-card-78')).not.toBeInTheDocument();

    // Filter to Locked only -> only #001 stays
    await user.click(within(statusGroup).getByRole('button', { name: 'Locked' }));
    expect(screen.getByTestId('locked-dex-card-1')).toBeInTheDocument();
    expect(screen.queryByTestId('unlocked-dex-card-2')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unlocked-dex-card-9001')).not.toBeInTheDocument();

    // Reset status & category, switch to Land -> includes habitat 'both' (#067) and 'land' (#078)
    await user.click(within(statusGroup).getByRole('button', { name: 'All' }));
    await user.click(within(categoryGroup).getByRole('button', { name: 'All Categories' }));
    await user.click(within(habitatGroup).getByRole('button', { name: 'Land' }));

    expect(screen.getByTestId('unlocked-dex-card-67')).toBeInTheDocument();
    expect(screen.getByTestId('locked-dex-card-78')).toBeInTheDocument();
    expect(screen.queryByTestId('locked-dex-card-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unlocked-dex-card-2')).not.toBeInTheDocument();
  });

  it('keeps search spoiler-safe: searching a locked species name returns zero matches while unlocked species match', async () => {
    const user = userEvent.setup();
    renderDexPage();

    await screen.findByTestId('locked-dex-card-1');

    const searchInput = screen.getByRole('searchbox', { name: /Search unlocked species/i });

    // Searching for locked Common Snook returns zero matches
    await user.type(searchInput, 'Snook');
    expect(screen.getByText(/No matching wildlife entries/i)).toBeInTheDocument();
    expect(screen.queryByTestId('locked-dex-card-1')).not.toBeInTheDocument();

    // Searching for unlocked Red Drum returns only Red Drum
    await user.clear(searchInput);
    await user.type(searchInput, 'Red Drum');
    expect(screen.getByTestId('unlocked-dex-card-2')).toBeInTheDocument();
    expect(screen.queryByTestId('locked-dex-card-1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('unlocked-dex-card-67')).not.toBeInTheDocument();
  });

  it('switches regions via the region selector when multiple active regions exist', async () => {
    const user = userEvent.setup();
    renderDexPage();

    const selector = await screen.findByRole('combobox', { name: /Active region/i });
    await user.selectOptions(selector, 'texas-gulf');

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: /Texas Gulf Coast Wildlife Dex/i }),
      ).toBeInTheDocument();
    });
    expect(screen.getByTestId('locked-dex-card-10')).toBeInTheDocument();
  });
});
