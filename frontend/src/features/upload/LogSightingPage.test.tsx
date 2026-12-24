import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../auth/AuthContext';
import type { AuthClient } from '../../lib/cognito';
import type { GeolocationProvider } from '../map/LocationPicker';
import { LogSightingPage, type LogSightingServiceDeps } from './LogSightingPage';
import type { PreparedPhoto } from './photoPrep';
import type { CreateSightingResponse, IdentifyResponse } from './types';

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

const PREPARED_PHOTO: PreparedPhoto = {
  blob: new Blob(['jpeg-data'], { type: 'image/jpeg' }),
  contentType: 'image/jpeg',
  sizeBytes: 12345,
  width: 1600,
  height: 1200,
  originalWidth: 4032,
  originalHeight: 3024,
  previewUrl: 'blob:mock-preview',
  metadata: {
    observedAt: '2026-04-10T14:30:00.000Z',
    hasExifDate: true,
    lat: 26.6215,
    lng: -82.1422,
  },
};

const SNAKE_IDENTIFY_RESPONSE: IdentifyResponse = {
  region_id: 'swfl',
  region_display_name: 'Southwest Florida',
  upload_key: 'tmp/user-1/snake.jpg',
  is_wildlife: true,
  valid_in_region: true,
  rejection_reason: null,
  top_match: {
    common_name: 'Banded Water Snake',
    scientific_name: 'nerodia-fasciata',
    scientific_display_name: 'Nerodia fasciata',
    confidence: 0.72,
    category: 'reptile_amphibian',
    habitat_type: 'both',
    brief_distinguishing_note: 'Non-venomous with dark crossbands and round pupils.',
    catalog_status: 'seeded',
    is_bonus: false,
    dex_number: 52,
  },
  runner_ups: [
    {
      common_name: 'Florida Cottonmouth',
      scientific_name: 'agkistrodon-conanti',
      scientific_display_name: 'Agkistrodon conanti',
      confidence: 0.64,
      category: 'reptile_amphibian',
      habitat_type: 'both',
      brief_distinguishing_note: 'Heavy-bodied pit viper with dark facial mask.',
      catalog_status: 'seeded',
      is_bonus: false,
      dex_number: 55,
    },
  ],
  candidates: [
    {
      common_name: 'Banded Water Snake',
      scientific_name: 'nerodia-fasciata',
      scientific_display_name: 'Nerodia fasciata',
      confidence: 0.72,
      category: 'reptile_amphibian',
      habitat_type: 'both',
      brief_distinguishing_note: 'Non-venomous with dark crossbands and round pupils.',
      catalog_status: 'seeded',
      is_bonus: false,
      dex_number: 52,
    },
    {
      common_name: 'Florida Cottonmouth',
      scientific_name: 'agkistrodon-conanti',
      scientific_display_name: 'Agkistrodon conanti',
      confidence: 0.64,
      category: 'reptile_amphibian',
      habitat_type: 'both',
      brief_distinguishing_note: 'Heavy-bodied pit viper with dark facial mask.',
      catalog_status: 'seeded',
      is_bonus: false,
      dex_number: 55,
    },
  ],
};

function makeSavedResponse(
  commonName: string,
  scientificName: string,
  scientificDisplay: string,
): CreateSightingResponse {
  return {
    newly_unlocked: true,
    sighting: {
      sighting_id: 'sighting-99',
      region_id: 'swfl',
      scientific_name: scientificName,
      observed_at: '2026-04-10T14:30:00.000Z',
      photo_key: 'users/user-1/sightings/sighting-99/original.jpg',
      thumbnail_key: 'users/user-1/sightings/sighting-99/thumb.jpg',
      photo_url: 'https://example.com/original.jpg',
      thumbnail_url: 'https://example.com/thumb.jpg',
      location_label: 'Corkscrew Swamp',
      lat: 26.6215,
      lng: -82.1422,
      notes: 'Relocated safely away from garage.',
      created_at: '2026-04-10T14:35:00.000Z',
      updated_at: '2026-04-10T14:35:00.000Z',
    },
    unlock: {
      region_id: 'swfl',
      scientific_name: scientificName,
      sighting_count: 1,
      unlocked_at: '2026-04-10T14:35:00.000Z',
      first_seen_at: '2026-04-10T14:30:00.000Z',
      last_seen_at: '2026-04-10T14:30:00.000Z',
      trophy_photo_key: 'users/user-1/sightings/sighting-99/original.jpg',
      trophy_photo_url: 'https://example.com/original.jpg',
      trophy_sighting_id: 'sighting-99',
    },
    species: {
      region_id: 'swfl',
      dex_number: 55,
      is_bonus: false,
      scientific_name: scientificName,
      scientific_display_name: scientificDisplay,
      common_name: commonName,
      category: 'reptile_amphibian',
      habitat_type: 'both',
      native_status: 'native',
      size_summary: '24-48 in',
      weight_summary: '1-4 lb',
      blurb: 'Venomous semi-aquatic pit viper native to Florida wetlands.',
      safety_note: 'Venomous! Maintain safe distance and use professional relocation gear.',
      is_venomous_or_hazardous: true,
      citations: [{ title: 'FWC', url: 'https://myfwc.com/cottonmouth' }],
      regional_habitat: 'Freshwater marshes, cypress swamps, and canals.',
      regulation_note: 'Native wildlife; do not kill unnecessarily.',
      trophy_photo_url: 'https://example.com/original.jpg',
    },
  };
}

async function renderUploadPage(
  services: LogSightingServiceDeps,
  geolocationProvider?: GeolocationProvider | null,
) {
  const verifySession = vi.fn().mockResolvedValue({
    user_id: 'user-1',
    email: 'angler@example.com',
  });

  render(
    <AuthProvider authClient={createSignedInClient()} verifySession={verifySession}>
      <LogSightingPage services={services} geolocationProvider={geolocationProvider} />
    </AuthProvider>,
  );

  await waitFor(() => {
    expect(verifySession).toHaveBeenCalledTimes(1);
  });
}

describe('LogSightingPage', () => {
  it('allows picking a runner-up lookalike and submits the chosen species with editable area label and notes', async () => {
    const user = userEvent.setup();
    const submitSighting = vi
      .fn()
      .mockResolvedValue(
        makeSavedResponse('Florida Cottonmouth', 'agkistrodon-conanti', 'Agkistrodon conanti'),
      );

    await renderUploadPage({
      preparePhoto: vi.fn().mockResolvedValue(PREPARED_PHOTO),
      presignUpload: vi.fn().mockResolvedValue({
        upload_url: 'https://s3.example.com/put',
        upload_key: 'tmp/user-1/snake.jpg',
        content_type: 'image/jpeg',
        expires_in: 300,
        max_bytes: 10_000_000,
      }),
      uploadToS3: vi.fn().mockResolvedValue(undefined),
      identifyPhoto: vi.fn().mockResolvedValue(SNAKE_IDENTIFY_RESPONSE),
      submitSighting,
    });

    const input = await screen.findByLabelText(/Choose photo from camera roll/i);
    await user.upload(input, new File(['img'], 'snake.jpg', { type: 'image/jpeg' }));

    // Confirm top match and runner-up appear
    const runnerUpBtn = await screen.findByTestId('candidate-option-agkistrodon-conanti');
    expect(screen.getByTestId('candidate-option-nerodia-fasciata')).toHaveAttribute(
      'aria-checked',
      'true',
    );

    // Pick runner-up #2 (Florida Cottonmouth)
    await user.click(runnerUpBtn);
    expect(runnerUpBtn).toHaveAttribute('aria-checked', 'true');

    await user.type(screen.getByLabelText(/Area \/ Location Label/i), 'Corkscrew Swamp');
    await user.type(screen.getByLabelText(/Notes/i), 'Relocated safely away from garage.');

    await user.click(screen.getByRole('button', { name: /Confirm & Log Sighting/i }));

    await waitFor(() => {
      expect(submitSighting).toHaveBeenCalledTimes(1);
    });
    expect(submitSighting).toHaveBeenCalledWith(
      'swfl',
      expect.objectContaining({
        upload_key: 'tmp/user-1/snake.jpg',
        scientific_name: 'agkistrodon-conanti',
        common_name: 'Florida Cottonmouth',
        location_label: 'Corkscrew Swamp',
        notes: 'Relocated safely away from garage.',
        lat: 26.6215,
        lng: -82.1422,
      }),
      'jwt-token',
    );

    expect(await screen.findByTestId('sighting-saved-confirmation')).toHaveTextContent(
      /New Wildlife Dex Entry Unlocked: Florida Cottonmouth/i,
    );
  });

  it('supports manual species override submission', async () => {
    const user = userEvent.setup();
    const submitSighting = vi
      .fn()
      .mockResolvedValue(
        makeSavedResponse('Eastern Diamondback Rattlesnake', 'crotalus-adamanteus', 'Crotalus adamanteus'),
      );

    await renderUploadPage({
      preparePhoto: vi.fn().mockResolvedValue(PREPARED_PHOTO),
      presignUpload: vi.fn().mockResolvedValue({
        upload_url: 'https://s3.example.com/put',
        upload_key: 'tmp/user-1/snake.jpg',
        content_type: 'image/jpeg',
        expires_in: 300,
        max_bytes: 10_000_000,
      }),
      uploadToS3: vi.fn().mockResolvedValue(undefined),
      identifyPhoto: vi.fn().mockResolvedValue(SNAKE_IDENTIFY_RESPONSE),
      submitSighting,
    });

    const input = await screen.findByLabelText(/Choose photo from camera roll/i);
    await user.upload(input, new File(['img'], 'rattler.jpg', { type: 'image/jpeg' }));

    await user.click(await screen.findByTestId('manual-override-option'));
    await user.type(
      screen.getByLabelText(/Species common or scientific name/i),
      'Eastern Diamondback Rattlesnake',
    );
    await user.click(screen.getByRole('button', { name: /Confirm & Log Sighting/i }));

    await waitFor(() => {
      expect(submitSighting).toHaveBeenCalledWith(
        'swfl',
        expect.objectContaining({
          upload_key: 'tmp/user-1/snake.jpg',
          manual_species_name: 'Eastern Diamondback Rattlesnake',
        }),
        'jwt-token',
      );
    });
  });

  it('displays a friendly out-of-region rejection screen without unlocking any entry', async () => {
    const user = userEvent.setup();
    const submitSighting = vi.fn();

    await renderUploadPage({
      preparePhoto: vi.fn().mockResolvedValue(PREPARED_PHOTO),
      presignUpload: vi.fn().mockResolvedValue({
        upload_url: 'https://s3.example.com/put',
        upload_key: 'tmp/user-1/polar.jpg',
        content_type: 'image/jpeg',
        expires_in: 300,
        max_bytes: 10_000_000,
      }),
      uploadToS3: vi.fn().mockResolvedValue(undefined),
      identifyPhoto: vi.fn().mockResolvedValue({
        region_id: 'swfl',
        region_display_name: 'Southwest Florida',
        upload_key: 'tmp/user-1/polar.jpg',
        is_wildlife: true,
        valid_in_region: false,
        rejection_reason: 'Polar Bears live in the Arctic and are not found in Southwest Florida.',
        top_match: null,
        runner_ups: [],
        candidates: [],
      }),
      submitSighting,
    });

    const input = await screen.findByLabelText(/Choose photo from camera roll/i);
    await user.upload(input, new File(['img'], 'polar.jpg', { type: 'image/jpeg' }));

    const rejected = await screen.findByTestId('out-of-region-screen');
    expect(rejected).toHaveTextContent(/Polar Bears live in the Arctic/i);
    expect(rejected).toHaveTextContent(/No Wildlife Dex entry was unlocked/i);
    expect(submitSighting).not.toHaveBeenCalled();

    // Clicking Try Another Photo returns to the picker
    await user.click(screen.getByRole('button', { name: /Try Another Photo/i }));
    expect(screen.getByRole('button', { name: /Take Photo/i })).toBeInTheDocument();
  });

  it('shows missing-GPS status and lets the user set current location before confirming', async () => {
    const user = userEvent.setup();
    const submitSighting = vi
      .fn()
      .mockResolvedValue(
        makeSavedResponse('Banded Water Snake', 'nerodia-fasciata', 'Nerodia fasciata'),
      );
    const geoProvider: GeolocationProvider = {
      getCurrentPosition: vi.fn((success) => {
        success({
          coords: { latitude: 26.512345, longitude: -81.987654 },
        } as GeolocationPosition);
      }),
    };

    await renderUploadPage(
      {
        preparePhoto: vi.fn().mockResolvedValue({
          ...PREPARED_PHOTO,
          metadata: {
            ...PREPARED_PHOTO.metadata,
            lat: null,
            lng: null,
          },
        }),
        presignUpload: vi.fn().mockResolvedValue({
          upload_url: 'https://s3.example.com/put',
          upload_key: 'tmp/user-1/snake.jpg',
          content_type: 'image/jpeg',
          expires_in: 300,
          max_bytes: 10_000_000,
        }),
        uploadToS3: vi.fn().mockResolvedValue(undefined),
        identifyPhoto: vi.fn().mockResolvedValue(SNAKE_IDENTIFY_RESPONSE),
        submitSighting,
      },
      geoProvider,
    );

    const input = await screen.findByLabelText(/Choose photo from camera roll/i);
    await user.upload(input, new File(['img'], 'stripped.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByTestId('location-picker-status')).toHaveTextContent(
      /No GPS found in photo/i,
    );

    await user.click(screen.getByRole('button', { name: /Use Current Location/i }));
    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(
      /from current location/i,
    );

    await user.click(screen.getByRole('button', { name: /Confirm & Log Sighting/i }));

    await waitFor(() => {
      expect(submitSighting).toHaveBeenCalledWith(
        'swfl',
        expect.objectContaining({
          lat: 26.512345,
          lng: -81.987654,
        }),
        'jwt-token',
      );
    });
  });

  it('allows clearing extracted EXIF coordinates before saving', async () => {
    const user = userEvent.setup();
    const submitSighting = vi
      .fn()
      .mockResolvedValue(
        makeSavedResponse('Banded Water Snake', 'nerodia-fasciata', 'Nerodia fasciata'),
      );

    await renderUploadPage({
      preparePhoto: vi.fn().mockResolvedValue(PREPARED_PHOTO),
      presignUpload: vi.fn().mockResolvedValue({
        upload_url: 'https://s3.example.com/put',
        upload_key: 'tmp/user-1/snake.jpg',
        content_type: 'image/jpeg',
        expires_in: 300,
        max_bytes: 10_000_000,
      }),
      uploadToS3: vi.fn().mockResolvedValue(undefined),
      identifyPhoto: vi.fn().mockResolvedValue(SNAKE_IDENTIFY_RESPONSE),
      submitSighting,
    });

    const input = await screen.findByLabelText(/Choose photo from camera roll/i);
    await user.upload(input, new File(['img'], 'snake.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByTestId('location-picker-status')).toHaveTextContent(
      /from photo EXIF/i,
    );

    await user.click(screen.getByRole('button', { name: /Clear Pin/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Log Sighting/i }));

    await waitFor(() => {
      expect(submitSighting).toHaveBeenCalledWith(
        'swfl',
        expect.objectContaining({
          lat: null,
          lng: null,
        }),
        'jwt-token',
      );
    });
  });
});
