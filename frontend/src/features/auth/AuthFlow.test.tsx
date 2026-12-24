import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AppRoutes } from '../../App';
import type { AuthClient } from '../../lib/cognito';
import { AuthProvider } from './AuthContext';

function createMockAuthClient(overrides: Partial<AuthClient> = {}): AuthClient {
  return {
    getCurrentSession: vi.fn().mockResolvedValue(null),
    signIn: vi.fn(),
    completeNewPassword: vi.fn(),
    forgotPassword: vi.fn(),
    confirmForgotPassword: vi.fn(),
    signOut: vi.fn(),
    ...overrides,
  };
}

describe('Authentication gate and Cognito flows', () => {
  it('hides protected routes and shows autofill-ready sign-in form for unauthenticated visitors', async () => {
    const client = createMockAuthClient();

    render(
      <AuthProvider authClient={client} verifySession={vi.fn()}>
        <MemoryRouter initialEntries={['/map']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    const emailInput = await screen.findByLabelText(/Email address/i);
    const passwordInput = screen.getByLabelText(/^Password$/i);

    expect(emailInput).toHaveAttribute('autocomplete', 'username');
    expect(passwordInput).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.queryByRole('heading', { name: /Private Sightings Map/i })).not.toBeInTheDocument();
  });

  it('signs in a returning user, verifies /me, and allows signing out', async () => {
    const user = userEvent.setup();
    const client = createMockAuthClient({
      signIn: vi.fn().mockResolvedValue({
        status: 'AUTHENTICATED',
        session: {
          idToken: 'valid-jwt',
          accessToken: 'valid-access',
          userId: 'sub-123',
          email: 'dad@example.com',
        },
      }),
    });
    const verifySession = vi.fn().mockResolvedValue({
      user_id: 'sub-123',
      email: 'dad@example.com',
    });

    render(
      <AuthProvider authClient={client} verifySession={verifySession}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await user.type(await screen.findByLabelText(/Email address/i), 'dad@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'Snook2026');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    expect(verifySession).toHaveBeenCalledWith('valid-jwt');
    expect(
      await screen.findByRole('heading', { name: /Southwest Florida Wildlife Dex/i }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Sign out/i }));
    expect(client.signOut).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('heading', { name: /^Sign In$/i })).toBeInTheDocument();
  });

  it('prompts first-login invited user to set a permanent password', async () => {
    const user = userEvent.setup();
    const fakeChallenge = { username: 'dad@example.com' };
    const client = createMockAuthClient({
      signIn: vi.fn().mockResolvedValue({
        status: 'NEW_PASSWORD_REQUIRED',
        email: 'dad@example.com',
        challenge: fakeChallenge,
      }),
      completeNewPassword: vi.fn().mockResolvedValue({
        idToken: 'new-jwt',
        accessToken: 'new-access',
        userId: 'sub-123',
        email: 'dad@example.com',
      }),
    });
    const verifySession = vi.fn().mockResolvedValue({
      user_id: 'sub-123',
      email: 'dad@example.com',
    });

    render(
      <AuthProvider authClient={client} verifySession={verifySession}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await user.type(await screen.findByLabelText(/Email address/i), 'dad@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'TempPass123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    expect(await screen.findByText(/Set Your Permanent Password/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^New password$/i), 'Tarpon2026');
    await user.type(screen.getByLabelText(/Confirm new password/i), 'Tarpon2026');
    await user.click(screen.getByRole('button', { name: /Set Password & Sign In/i }));

    expect(client.completeNewPassword).toHaveBeenCalledWith(fakeChallenge, 'Tarpon2026');
    expect(
      await screen.findByRole('heading', { name: /Southwest Florida Wildlife Dex/i }),
    ).toBeInTheDocument();
  });

  it('displays a generic error message when invalid credentials are submitted', async () => {
    const user = userEvent.setup();
    const client = createMockAuthClient({
      signIn: vi.fn().mockRejectedValue(new Error('UserNotFoundException')),
    });

    render(
      <AuthProvider authClient={client} verifySession={vi.fn()}>
        <MemoryRouter initialEntries={['/']}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>,
    );

    await user.type(await screen.findByLabelText(/Email address/i), 'wrong@example.com');
    await user.type(screen.getByLabelText(/^Password$/i), 'BadPass123');
    await user.click(screen.getByRole('button', { name: /^Sign In$/i }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Invalid email or password/i);
    expect(alert).not.toHaveTextContent(/UserNotFoundException/i);
  });
});
