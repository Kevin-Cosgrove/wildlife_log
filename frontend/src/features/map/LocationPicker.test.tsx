import { useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  LocationPicker,
  type GeolocationProvider,
  type LocationSource,
  type SightingCoords,
} from './LocationPicker';

function StatefulPicker({
  initialCoords = { lat: null, lng: null },
  initialSource = 'none',
  geolocationProvider,
  onValidationChange,
}: {
  initialCoords?: SightingCoords;
  initialSource?: LocationSource;
  geolocationProvider?: GeolocationProvider | null;
  onValidationChange?: (hasError: boolean) => void;
}) {
  const [coords, setCoords] = useState<SightingCoords>(initialCoords);
  const [source, setSource] = useState<LocationSource>(initialSource);
  return (
    <LocationPicker
      regionId="swfl"
      value={coords}
      source={source}
      geolocationProvider={geolocationProvider}
      onValidationChange={onValidationChange}
      onChange={(next, nextSource) => {
        setCoords(next);
        setSource(nextSource);
      }}
    />
  );
}

describe('LocationPicker', () => {
  it('sets coordinates from Use Current Location and supports Clear Pin', async () => {
    const user = userEvent.setup();
    const provider: GeolocationProvider = {
      getCurrentPosition: vi.fn((success) => {
        success({
          coords: { latitude: 26.5629123, longitude: -81.9495432 },
        } as GeolocationPosition);
      }),
    };

    render(<StatefulPicker geolocationProvider={provider} />);

    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(
      /No GPS found in photo/i,
    );

    await user.click(screen.getByRole('button', { name: /Use Current Location/i }));

    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(
      /Private pin: 26\.5629, -81\.9495 \(from current location\)/i,
    );
    expect(screen.getByLabelText(/Latitude/i)).toHaveValue('26.562912');
    expect(screen.getByLabelText(/Longitude/i)).toHaveValue('-81.949543');

    await user.click(screen.getByRole('button', { name: /Clear Pin/i }));
    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(
      /No GPS found in photo/i,
    );
    expect(screen.getByLabelText(/Latitude/i)).toHaveValue('');
    expect(screen.getByLabelText(/Longitude/i)).toHaveValue('');
  });

  it('shows a non-blocking error when geolocation permission is denied', async () => {
    const user = userEvent.setup();
    const provider: GeolocationProvider = {
      getCurrentPosition: vi.fn((_success, error) => {
        error?.({ code: 1, message: 'Permission denied' } as GeolocationPositionError);
      }),
    };

    render(<StatefulPicker geolocationProvider={provider} />);
    await user.click(screen.getByRole('button', { name: /Use Current Location/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(/permission denied/i);
  });

  it('toggles an inline offline bundled map with zero external tile elements', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <StatefulPicker
        initialCoords={{ lat: 26.6215, lng: -82.1422 }}
        initialSource="exif"
      />,
    );

    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(/from photo EXIF/i);
    await user.click(screen.getByRole('button', { name: /Pick on Map/i }));

    const mapWrapper = await screen.findByTestId('location-picker-map');
    await waitFor(() => {
      const mapEl = mapWrapper.querySelector('.leaflet-container');
      expect(mapEl?.getAttribute('data-basemap-mode')).toBe('bundled');
    });
    expect(container.querySelectorAll('.leaflet-tile')).toHaveLength(0);
    expect(container.querySelector('[data-testid="location-picker-pin-marker"]')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: /Hide Map/i }));
    expect(screen.queryByTestId('location-picker-map')).not.toBeInTheDocument();
  });

  it('validates half-filled and out-of-range manual coordinates', async () => {
    const user = userEvent.setup();
    const onValidationChange = vi.fn();
    render(<StatefulPicker onValidationChange={onValidationChange} />);

    const latInput = screen.getByLabelText(/Latitude/i);
    const lngInput = screen.getByLabelText(/Longitude/i);

    await user.type(latInput, '26.5');
    expect(screen.getByTestId('location-picker-error')).toHaveTextContent(
      /Enter both latitude and longitude/i,
    );
    expect(onValidationChange).toHaveBeenLastCalledWith(true);

    await user.type(lngInput, '-200');
    expect(screen.getByTestId('location-picker-error')).toHaveTextContent(
      /between -90 and 90 and longitude between -180 and 180/i,
    );
    expect(onValidationChange).toHaveBeenLastCalledWith(true);

    await user.clear(lngInput);
    await user.type(lngInput, '-81.95');
    expect(screen.queryByTestId('location-picker-error')).not.toBeInTheDocument();
    expect(onValidationChange).toHaveBeenLastCalledWith(false);
    expect(screen.getByTestId('location-picker-status')).toHaveTextContent(
      /Private pin: 26\.5000, -81\.9500 \(set manually\)/i,
    );
  });
});
