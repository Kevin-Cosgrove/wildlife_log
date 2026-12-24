import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../lib/api';
import type { AuthClient } from '../../lib/cognito';
import { AuthProvider } from '../auth/AuthContext';
import { SpeciesDetailPage, type SpeciesDetailServiceDeps } from './SpeciesDetailPage';
import { UnlockReveal } from './UnlockReveal';
import type { SpeciesDetailResponse } from './types';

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

function makeDetailResponse(): SpeciesDetailResponse {
  return {
    region_id: 'swfl',
    species: {
      region_id: 'swfl',
      dex_number: 55,
      is_bonus: false,
      scientific_name: 'agkistrodon-conanti',
      scientific_display_name: 'Agkistrodon conanti',
      common_name: 'Florida Cottonmouth',
      category: 'reptile_amphibian',
      habitat_type: 'both',
      native_status: 'native',
      size_summary: '24-48 in (61-122 cm)',
      weight_summary: '1-4 lb (0.5-1.8 kg)',
      blurb: 'Heavy-bodied semi-aquatic pit viper recognized by its white inner mouth display.',
      safety_note: 'Venomous pit viper. Maintain distance and use snake tongs during relocations.',
      is_venomous_or_hazardous: true,
      citations: [
        {
          title: 'FWC Florida Cottonmouth Profile',
          url: 'https://myfwc.com/wildlifehabitats/profiles/reptiles/snakes/cottonmouth/',
        },
      ],
      regional_habitat: 'Freshwater marshes, cypress sloughs, and mangrove fringes across SWFL.',
      regulation_note: 'Native Florida wildlife; relocate safely when encountered on residential property.',
      trophy_photo_url: 'https://example.com/cottonmouth-1.jpg',
    },
    unlock: {
      region_id: 'swfl',
      scientific_name: 'agkistrodon-conanti',
      sighting_count: 2,
      unlocked_at: '2026-04-01T12:00:00Z',
      first_seen_at: '2026-04-01T12:00:00Z',
      last_seen_at: '2026-04-05T16:30:00Z',
      trophy_photo_key: 'users/user-1/sightings/s1/original.jpg',
      trophy_photo_url: 'https://example.com/cottonmouth-1.jpg',
      trophy_sighting_id: 's1',
    },
    sightings: [
      {
        sighting_id: 's2',
        region_id: 'swfl',
        scientific_name: 'agkistrodon-conanti',
        observed_at: '2026-04-05T16:30:00Z',
        photo_key: 'users/user-1/sightings/s2/original.jpg',
        thumbnail_key: 'users/user-1/sightings/s2/thumb.jpg',
        photo_url: 'https://example.com/cottonmouth-2.jpg',
        thumbnail_url: 'https://example.com/cottonmouth-2-thumb.jpg',
        location_label: 'Estero River',
        lat: 26.432,
        lng: -81.812,
        notes: 'Basking on cypress knee.',
        is_trophy: false,
        created_at: '2026-04-05T16:35:00Z',
        updated_at: '2026-04-05T16:35:00Z',
      },
      {
        sighting_id: 's1',
        region_id: 'swfl',
        scientific_name: 'agkistrodon-conanti',
        observed_at: '2026-04-01T12:00:00Z',
        photo_key: 'users/user-1/sightings/s1/original.jpg',
        thumbnail_key: 'users/user-1/sightings/s1/thumb.jpg',
        photo_url: 'https://example.com/cottonmouth-1.jpg',
        thumbnail_url: 'https://example.com/cottonmouth-1-thumb.jpg',
        location_label: 'Corkscrew Canal',
        lat: 26.374,
        lng: -81.601,
        notes: 'Relocated safely to preserve.',
        is_trophy: true,
        created_at: '2026-04-01T12:05:00Z',
        updated_at: '2026-04-01T12:05:00Z',
      },
    ],
  };
}

async function renderDetailPage(services: SpeciesDetailServiceDeps) {
  const verifySession = vi.fn().mockResolvedValue({
    user_id: 'user-1',
    email: 'angler@example.com',
  });

  render(
    <AuthProvider authClient={createSignedInClient()} verifySession={verifySession}>
      <MemoryRouter initialEntries={['/regions/swfl/species/agkistrodon-conanti']}>
        <Routes>
          <Route
            path="/regions/:regionId/species/:scientificName"
            element={<SpeciesDetailPage services={services} />}
          />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  );

  await waitFor(() => {
    expect(verifySession).toHaveBeenCalledTimes(1);
  });
}

describe('SpeciesDetailPage & UnlockReveal', () => {
  it('renders unlocked species facts, badges, citations, and chronological sightings', async () => {
    await renderDetailPage({
      getDetail: vi.fn().mockResolvedValue(makeDetailResponse()),
    });

    expect(await screen.findByRole('heading', { name: 'Florida Cottonmouth' })).toBeInTheDocument();
    expect(screen.getByTestId('hero-trophy-photo')).toHaveAttribute(
      'src',
      'https://example.com/cottonmouth-1.jpg',
    );
    expect(screen.getByText('24-48 in (61-122 cm)')).toBeInTheDocument();
    expect(screen.getByText('1-4 lb (0.5-1.8 kg)')).toBeInTheDocument();
    expect(screen.getByTestId('badge-native-status')).toHaveTextContent('Native');
    expect(screen.getByTestId('badge-safety')).toHaveTextContent('Venomous / Hazard');
    expect(screen.getByTestId('badge-regulation')).toHaveTextContent('Protected / Regulations');

    const citationLink = screen.getByRole('link', { name: /FWC Florida Cottonmouth Profile/i });
    expect(citationLink).toHaveAttribute(
      'href',
      'https://myfwc.com/wildlifehabitats/profiles/reptiles/snakes/cottonmouth/',
    );

    expect(screen.getByTestId('sighting-card-s2')).toBeInTheDocument();
    expect(screen.getByTestId('sighting-card-s1')).toBeInTheDocument();
    expect(screen.getByTestId('trophy-badge-s1')).toBeInTheDocument();
  });

  it('supports inline sighting editing and trophy photo swap', async () => {
    const user = userEvent.setup();
    const detail = makeDetailResponse();
    const updateSighting = vi.fn().mockResolvedValue({
      sighting: {
        ...detail.sightings[0],
        location_label: 'Estero Bay Preserve',
        notes: 'Updated field note after release.',
      },
    });
    const setTrophy = vi.fn().mockResolvedValue({
      region_id: 'swfl',
      scientific_name: 'agkistrodon-conanti',
      trophy_sighting_id: 's2',
      trophy_photo_key: 'users/user-1/sightings/s2/original.jpg',
      trophy_photo_url: 'https://example.com/cottonmouth-2.jpg',
    });

    await renderDetailPage({
      getDetail: vi.fn().mockResolvedValue(detail),
      updateSighting,
      setTrophy,
    });

    const cardS2 = await screen.findByTestId('sighting-card-s2');

    // Inline edit sighting s2
    await user.click(within(cardS2).getByRole('button', { name: 'Edit' }));
    const locInput = within(cardS2).getByLabelText(/Location Label/i);
    await user.clear(locInput);
    await user.type(locInput, 'Estero Bay Preserve');
    const notesInput = within(cardS2).getByLabelText(/Notes/i);
    await user.clear(notesInput);
    await user.type(notesInput, 'Updated field note after release.');
    await user.click(within(cardS2).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(updateSighting).toHaveBeenCalledWith(
        's2',
        expect.objectContaining({
          location_label: 'Estero Bay Preserve',
          notes: 'Updated field note after release.',
        }),
        'jwt-token',
      );
    });
    expect(await within(cardS2).findByText('Estero Bay Preserve')).toBeInTheDocument();

    // Swap trophy photo to s2
    await user.click(within(cardS2).getByRole('button', { name: /Set as Trophy Photo/i }));

    await waitFor(() => {
      expect(setTrophy).toHaveBeenCalledWith('swfl', 'agkistrodon-conanti', 's2', 'jwt-token');
    });
    expect(screen.getByTestId('hero-trophy-photo')).toHaveAttribute(
      'src',
      'https://example.com/cottonmouth-2.jpg',
    );
    expect(screen.getByTestId('trophy-badge-s2')).toBeInTheDocument();
  });

  it('adds coordinates to an unpinned sighting and clears coordinates on a pinned sighting', async () => {
    const user = userEvent.setup();
    const detail = makeDetailResponse();
    // Make s2 unpinned initially
    detail.sightings[0] = { ...detail.sightings[0], lat: null, lng: null };

    const updateSighting = vi
      .fn()
      .mockResolvedValueOnce({
        sighting: { ...detail.sightings[0], lat: 26.5555, lng: -81.9999 },
      })
      .mockResolvedValueOnce({
        sighting: { ...detail.sightings[1], lat: null, lng: null },
      });

    await renderDetailPage({
      getDetail: vi.fn().mockResolvedValue(detail),
      updateSighting,
    });

    const cardS2 = await screen.findByTestId('sighting-card-s2');
    expect(within(cardS2).getByTestId('sighting-pin-badge-s2')).toHaveTextContent('No pin');

    await user.click(within(cardS2).getByRole('button', { name: 'Edit' }));
    await user.type(within(cardS2).getByLabelText(/Latitude/i), '26.5555');
    await user.type(within(cardS2).getByLabelText(/Longitude/i), '-81.9999');
    await user.click(within(cardS2).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(updateSighting).toHaveBeenNthCalledWith(
        1,
        's2',
        expect.objectContaining({
          lat: 26.5555,
          lng: -81.9999,
        }),
        'jwt-token',
      );
    });
    expect(await within(cardS2).findByTestId('sighting-pin-badge-s2')).toHaveTextContent('Pinned');

    // Clear pin on s1
    const cardS1 = screen.getByTestId('sighting-card-s1');
    expect(within(cardS1).getByTestId('sighting-pin-badge-s1')).toHaveTextContent('Pinned');
    await user.click(within(cardS1).getByRole('button', { name: 'Edit' }));
    await user.click(within(cardS1).getByRole('button', { name: /Clear Pin/i }));
    await user.click(within(cardS1).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => {
      expect(updateSighting).toHaveBeenNthCalledWith(
        2,
        's1',
        expect.objectContaining({
          lat: null,
          lng: null,
        }),
        'jwt-token',
      );
    });
    expect(await within(cardS1).findByTestId('sighting-pin-badge-s1')).toHaveTextContent('No pin');
  });

  it('handles deleting a trophy sighting and deleting the last sighting to re-lock', async () => {
    const user = userEvent.setup();
    const removeSighting = vi
      .fn()
      .mockResolvedValueOnce({
        deleted_sighting_id: 's1',
        region_id: 'swfl',
        scientific_name: 'agkistrodon-conanti',
        relocked: false,
        remaining_sightings: 1,
        new_trophy_photo_url: 'https://example.com/cottonmouth-2.jpg',
        new_trophy_sighting_id: 's2',
      })
      .mockResolvedValueOnce({
        deleted_sighting_id: 's2',
        region_id: 'swfl',
        scientific_name: 'agkistrodon-conanti',
        relocked: true,
        remaining_sightings: 0,
        new_trophy_photo_url: null,
        new_trophy_sighting_id: null,
      });

    await renderDetailPage({
      getDetail: vi.fn().mockResolvedValue(makeDetailResponse()),
      removeSighting,
    });

    // Delete s1 (current trophy) -> promotes s2
    const cardS1 = await screen.findByTestId('sighting-card-s1');
    await user.click(within(cardS1).getByRole('button', { name: 'Delete' }));
    await user.click(within(cardS1).getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(screen.queryByTestId('sighting-card-s1')).not.toBeInTheDocument();
    });
    expect(screen.getByTestId('hero-trophy-photo')).toHaveAttribute(
      'src',
      'https://example.com/cottonmouth-2.jpg',
    );

    // Delete last remaining sighting (s2) -> shows re-locked screen
    const cardS2 = screen.getByTestId('sighting-card-s2');
    await user.click(within(cardS2).getByRole('button', { name: 'Delete' }));
    await user.click(within(cardS2).getByRole('button', { name: 'Confirm Delete' }));

    expect(await screen.findByTestId('species-relocked-notice')).toHaveTextContent(
      /Species Returned to Locked State/i,
    );
  });

  it('renders spoiler-safe locked state on HTTP 403', async () => {
    await renderDetailPage({
      getDetail: vi.fn().mockRejectedValue(new ApiError(403, 'SPECIES_LOCKED', 'Locked')),
    });

    expect(await screen.findByTestId('species-locked-state')).toHaveTextContent(
      /Wildlife Dex Entry Locked/i,
    );
  });

  it('UnlockReveal displays animated bonus discovery card with CTA', () => {
    const detail = makeDetailResponse();
    render(
      <UnlockReveal
        result={{
          newly_unlocked: true,
          sighting: detail.sightings[0],
          unlock: detail.unlock,
          species: { ...detail.species, is_bonus: true, dex_number: 1001 },
        }}
        onViewSpecies={vi.fn()}
        onLogAnother={vi.fn()}
      />,
    );

    const card = screen.getByTestId('unlock-reveal-card');
    expect(card.className).toContain('animate-dex-unlock');
    expect(card).toHaveTextContent(/Bonus Discovery Unlocked!/i);
    expect(card).toHaveTextContent('#1001');
    expect(card).toHaveTextContent('Florida Cottonmouth');
  });
});
