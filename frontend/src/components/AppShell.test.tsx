import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../App';
import { AuthProvider } from '../features/auth/AuthContext';
import type { AuthClient } from '../lib/cognito';

function createSignedInClient(): AuthClient {
  return {
    getCurrentSession: vi.fn().mockResolvedValue({
      idToken: 'jwt-token',
      accessToken: 'access-token',
      userId: 'user-1',
      email: 'dad@example.com',
    }),
    signIn: vi.fn(),
    completeNewPassword: vi.fn(),
    forgotPassword: vi.fn(),
    confirmForgotPassword: vi.fn(),
    signOut: vi.fn(),
  };
}

describe('AppShell', () => {
  it('renders Coastal Field-Dex navigation items and navigates between routes', async () => {
    const user = userEvent.setup();
    const client = createSignedInClient();
    const verifySession = vi.fn().mockResolvedValue({
      user_id: 'user-1',
      email: 'dad@example.com',
    });

    render(
      <AuthProvider authClient={client} verifySession={verifySession}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    expect(
      await screen.findByRole('heading', { name: /Southwest Florida Wildlife Dex/i }),
    ).toBeInTheDocument();

    const mobileNav = screen.getByRole('navigation', { name: /Primary mobile navigation/i });
    const dexLink = mobileNav.querySelector('a[href="/"]');
    const logLink = mobileNav.querySelector('a[href="/log"]');
    const mapLink = mobileNav.querySelector('a[href="/map"]');
    const accountLink = mobileNav.querySelector('a[href="/account"]');

    expect(dexLink).toBeTruthy();
    expect(logLink).toBeTruthy();
    expect(mapLink).toBeTruthy();
    expect(accountLink).toBeTruthy();

    // Ensure touch target sizing classes (>= 44px) are applied on mobile nav links
    expect(dexLink?.className).toContain('min-h-[48px]');
    expect(dexLink?.className).toContain('min-w-[44px]');

    await user.click(mapLink!);
    expect(
      await screen.findByRole('heading', { name: /Private Sightings Map/i }),
    ).toBeInTheDocument();

    await user.click(logLink!);
    expect(
      await screen.findByRole('heading', { name: /Log a Sighting/i }),
    ).toBeInTheDocument();

    await user.click(accountLink!);
    expect(await screen.findByText('dad@example.com')).toBeInTheDocument();
  });
});
