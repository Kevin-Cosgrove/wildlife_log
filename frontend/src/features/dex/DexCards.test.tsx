import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LockedDexCard } from './LockedDexCard';
import { UnlockedDexCard } from './UnlockedDexCard';
import type { LockedDexEntry, UnlockedDexEntry } from './types';

describe('Dex cards', () => {
  it('LockedDexCard renders #NNN ??? and category/habitat badges only without names or images', () => {
    const entry = {
      dex_number: 14,
      locked: true,
      category: 'fish',
      habitat_type: 'water',
      is_bonus: false,
      // Simulate unexpected extra properties to verify component ignores them defensively
      common_name: 'Permit',
      scientific_name: 'trachinotus-falcatus',
    } as unknown as LockedDexEntry;

    const { container } = render(<LockedDexCard entry={entry} />);

    expect(screen.getByText('#014 ???')).toBeInTheDocument();
    expect(screen.getByText('Fish')).toBeInTheDocument();
    expect(screen.getByText('Water')).toBeInTheDocument();
    expect(container.textContent).not.toContain('Permit');
    expect(container.textContent).not.toContain('trachinotus-falcatus');
    expect(container.querySelector('img')).toBeNull();
  });

  it('UnlockedDexCard renders trophy photo, common name, dex #, native/invasive badge, bonus badge, and sighting count', () => {
    const entry: UnlockedDexEntry = {
      dex_number: 67,
      locked: false,
      scientific_name: 'iguana-iguana',
      scientific_display_name: 'Iguana iguana',
      common_name: 'Green Iguana',
      category: 'reptile_amphibian',
      habitat_type: 'both',
      native_status: 'invasive',
      sighting_count: 5,
      is_bonus: true,
      trophy_photo_url: 'https://example.com/iguana.jpg',
    };

    render(<UnlockedDexCard entry={entry} />);

    const img = screen.getByRole('img', { name: 'Green Iguana' });
    expect(img).toHaveAttribute('src', 'https://example.com/iguana.jpg');
    expect(screen.getByText('Green Iguana')).toBeInTheDocument();
    expect(screen.getByText('Iguana iguana')).toBeInTheDocument();
    expect(screen.getByText('#067')).toBeInTheDocument();
    expect(screen.getByText('Invasive')).toBeInTheDocument();
    expect(screen.getByText('Bonus')).toBeInTheDocument();
    expect(screen.getByText('5 sightings')).toBeInTheDocument();
    expect(screen.getByText('Land & Water')).toBeInTheDocument();
  });
});
