import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import type { AuthClient } from '../../lib/cognito';
import { useRegionalDex, useRegions } from './hooks';
import type { RegionalDexResponse, RegionsResponse } from './types';

function createSignedInClient(): AuthClient {
  return {
    getCurrentSession: vi.fn().mockResolvedValue({
      idToken: 'test-jwt-token',
      accessToken: 'test-access-token',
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

const REGIONS_FIXTURE: RegionsResponse = {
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
      seeded_species_count: 135,
    },
    {
      region_id: 'texas-gulf',
      display_name: 'Texas Gulf Coast',
      center_lat: 27.8,
      center_lng: -97.4,
      default_zoom: 8,
      bounds: { north: 29.8, south: 25.9, east: -93.8, west: -97.8 },
      is_active: true,
      seeded_species_count: 90,
    },
  ],
};

function makeDexFixture(regionId: string): RegionalDexResponse {
  return {
    region_id: regionId,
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
        dex_number: 1,
        locked: true,
        category: 'fish',
        habitat_type: 'water',
        is_bonus: false,
      },
    ],
  };
}

function HooksHarness({
  regionsFetcher,
  dexFetcher,
}: {
  regionsFetcher: (token: string) => Promise<RegionsResponse>;
  dexFetcher: (regionId: string, token: string) => Promise<RegionalDexResponse>;
}) {
  const regionsState = useRegions({ fetcher: regionsFetcher });
  const dexState = useRegionalDex(regionsState.selectedRegionId, {
    fetcher: dexFetcher,
  });

  return (
    <div>
      <div data-testid="regions-loading">{String(regionsState.loading)}</div>
      <div data-testid="regions-error">{regionsState.error ?? ''}</div>
      <div data-testid="selected-region">{regionsState.selectedRegionId}</div>
      <div data-testid="dex-loading">{String(dexState.loading)}</div>
      <div data-testid="dex-error">{dexState.error ?? ''}</div>
      <div data-testid="dex-region">{dexState.data?.region_id ?? ''}</div>
      <button
        type="button"
        onClick={() => regionsState.setSelectedRegionId('texas-gulf')}
      >
        Switch to Texas
      </button>
      <button type="button" onClick={dexState.refetch}>
        Retry Dex
      </button>
    </div>
  );
}

describe('useRegions and useRegionalDex hooks', () => {
  it('defaults to swfl, loads dex data, and refetches when switching regions', async () => {
    const user = userEvent.setup();
    const verifySession = vi.fn().mockResolvedValue({
      user_id: 'user-1',
      email: 'angler@example.com',
    });
    const regionsFetcher = vi.fn().mockResolvedValue(REGIONS_FIXTURE);
    const dexFetcher = vi.fn().mockImplementation((regionId: string) =>
      Promise.resolve(makeDexFixture(regionId)),
    );

    render(
      <AuthProvider authClient={createSignedInClient()} verifySession={verifySession}>
        <HooksHarness regionsFetcher={regionsFetcher} dexFetcher={dexFetcher} />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('dex-region')).toHaveTextContent('swfl');
    });
    expect(screen.getByTestId('selected-region')).toHaveTextContent('swfl');
    expect(regionsFetcher).toHaveBeenCalledWith('test-jwt-token');
    expect(dexFetcher).toHaveBeenCalledWith('swfl', 'test-jwt-token');

    await user.click(screen.getByRole('button', { name: /Switch to Texas/i }));

    await waitFor(() => {
      expect(screen.getByTestId('dex-region')).toHaveTextContent('texas-gulf');
    });
    expect(dexFetcher).toHaveBeenCalledWith('texas-gulf', 'test-jwt-token');
  });

  it('surfaces errors and recovers on refetch', async () => {
    const user = userEvent.setup();
    const verifySession = vi.fn().mockResolvedValue({
      user_id: 'user-1',
      email: 'angler@example.com',
    });
    const regionsFetcher = vi.fn().mockResolvedValue(REGIONS_FIXTURE);
    const dexFetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce(makeDexFixture('swfl'));

    render(
      <AuthProvider authClient={createSignedInClient()} verifySession={verifySession}>
        <HooksHarness regionsFetcher={regionsFetcher} dexFetcher={dexFetcher} />
      </AuthProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('dex-error')).toHaveTextContent('Network unavailable');
    });

    await user.click(screen.getByRole('button', { name: /Retry Dex/i }));

    await waitFor(() => {
      expect(screen.getByTestId('dex-error')).toHaveTextContent('');
      expect(screen.getByTestId('dex-region')).toHaveTextContent('swfl');
    });
  });
});
