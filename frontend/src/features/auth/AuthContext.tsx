import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { fetchMe, type MeResponse } from '../../lib/api';
import {
  createCognitoAuthClient,
  type AuthClient,
  type AuthSession,
} from '../../lib/cognito';

export interface AuthenticatedProfile {
  userId: string;
  email: string | null;
  token: string;
}

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'new_password_required'
  | 'authenticated';

export interface AuthContextValue {
  status: AuthStatus;
  user: AuthenticatedProfile | null;
  pendingEmail: string | null;
  error: string | null;
  clearError: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  completeNewPassword: (newPassword: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  confirmPasswordReset: (email: string, code: string, newPassword: string) => Promise<void>;
  signOut: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
  authClient?: AuthClient;
  verifySession?: (token: string) => Promise<MeResponse>;
}

const GENERIC_SIGN_IN_ERROR = 'Invalid email or password. Please check your credentials and try again.';

export function AuthProvider({
  children,
  authClient: injectedClient,
  verifySession = fetchMe,
}: AuthProviderProps) {
  const client = useMemo(() => injectedClient ?? createCognitoAuthClient(), [injectedClient]);

  const [status, setStatus] = useState<AuthStatus>('loading');
  const [user, setUser] = useState<AuthenticatedProfile | null>(null);
  const [pendingChallenge, setPendingChallenge] = useState<unknown>(null);
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const finalizeAuthenticatedSession = useCallback(
    async (session: AuthSession) => {
      try {
        const me = await verifySession(session.idToken);
        setUser({
          userId: me.user_id,
          email: me.email ?? session.email,
          token: session.idToken,
        });
        setPendingChallenge(null);
        setPendingEmail(null);
        setError(null);
        setStatus('authenticated');
      } catch {
        client.signOut();
        setUser(null);
        setStatus('unauthenticated');
        setError('Unable to verify your session. Please sign in again.');
      }
    },
    [client, verifySession],
  );

  useEffect(() => {
    let active = true;
    (async () => {
      const existing = await client.getCurrentSession();
      if (!active) return;
      if (!existing) {
        setStatus('unauthenticated');
        return;
      }
      await finalizeAuthenticatedSession(existing);
    })();
    return () => {
      active = false;
    };
  }, [client, finalizeAuthenticatedSession]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      setError(null);
      try {
        const result = await client.signIn(email, password);
        if (result.status === 'NEW_PASSWORD_REQUIRED') {
          setPendingChallenge(result.challenge);
          setPendingEmail(result.email);
          setStatus('new_password_required');
          return;
        }
        await finalizeAuthenticatedSession(result.session);
      } catch {
        setError(GENERIC_SIGN_IN_ERROR);
      }
    },
    [client, finalizeAuthenticatedSession],
  );

  const completeNewPassword = useCallback(
    async (newPassword: string) => {
      if (!pendingChallenge) {
        setError('Your password update session expired. Please sign in again.');
        setStatus('unauthenticated');
        return;
      }
      setError(null);
      try {
        const session = await client.completeNewPassword(pendingChallenge, newPassword);
        await finalizeAuthenticatedSession(session);
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Password must be at least 8 characters and include uppercase, lowercase, and a number.';
        setError(msg);
      }
    },
    [client, finalizeAuthenticatedSession, pendingChallenge],
  );

  const requestPasswordReset = useCallback(
    async (email: string) => {
      setError(null);
      try {
        await client.forgotPassword(email);
      } catch {
        setError('Unable to send a reset code. Please check your email and try again.');
        throw new Error('reset_failed');
      }
    },
    [client],
  );

  const confirmPasswordReset = useCallback(
    async (email: string, code: string, newPassword: string) => {
      setError(null);
      try {
        await client.confirmForgotPassword(email, code, newPassword);
      } catch {
        setError('Could not reset password. Verify the code and password requirements.');
        throw new Error('confirm_reset_failed');
      }
    },
    [client],
  );

  const signOut = useCallback(() => {
    client.signOut();
    setUser(null);
    setPendingChallenge(null);
    setPendingEmail(null);
    setError(null);
    setStatus('unauthenticated');
  }, [client]);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      pendingEmail,
      error,
      clearError,
      signIn,
      completeNewPassword,
      requestPasswordReset,
      confirmPasswordReset,
      signOut,
    }),
    [
      status,
      user,
      pendingEmail,
      error,
      clearError,
      signIn,
      completeNewPassword,
      requestPasswordReset,
      confirmPasswordReset,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
