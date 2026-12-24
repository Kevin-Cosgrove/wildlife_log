import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
  type CognitoUserSession,
} from 'amazon-cognito-identity-js';
import { getAppConfig } from './config';

export interface AuthSession {
  idToken: string;
  accessToken: string;
  userId: string;
  email: string | null;
}

export type SignInResult =
  | { status: 'AUTHENTICATED'; session: AuthSession }
  | { status: 'NEW_PASSWORD_REQUIRED'; email: string; challenge: unknown };

export interface AuthClient {
  getCurrentSession(): Promise<AuthSession | null>;
  signIn(email: string, password: string): Promise<SignInResult>;
  completeNewPassword(challenge: unknown, newPassword: string): Promise<AuthSession>;
  forgotPassword(email: string): Promise<void>;
  confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void>;
  signOut(): void;
}

function sessionToAuthSession(session: CognitoUserSession): AuthSession {
  const idTokenObj = session.getIdToken();
  const payload = idTokenObj.decodePayload() as Record<string, unknown>;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  const email =
    typeof payload.email === 'string'
      ? payload.email
      : typeof payload['cognito:username'] === 'string'
        ? payload['cognito:username']
        : null;

  return {
    idToken: idTokenObj.getJwtToken(),
    accessToken: session.getAccessToken().getJwtToken(),
    userId: sub,
    email,
  };
}

const LOCAL_SESSION_STORAGE_KEY = 'wildlife_dex_local_auth_session';

function createLocalDevAuthClient(): AuthClient {
  const getEndpoint = (): string => {
    const { apiEndpoint } = getAppConfig();
    if (!apiEndpoint) {
      throw new Error('Local API endpoint is not configured.');
    }
    return apiEndpoint;
  };

  const postLocalAuth = async <T>(path: string, body: Record<string, unknown>): Promise<T> => {
    const resp = await fetch(`${getEndpoint()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await resp.json().catch(() => ({}))) as T & {
      error?: { message?: string };
    };
    if (!resp.ok) {
      throw new Error(data.error?.message || `Auth request failed (${resp.status})`);
    }
    return data;
  };

  const saveSession = (session: AuthSession): void => {
    try {
      window.localStorage.setItem(LOCAL_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  };

  return {
    async getCurrentSession(): Promise<AuthSession | null> {
      try {
        const raw = window.localStorage.getItem(LOCAL_SESSION_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<AuthSession>;
        if (typeof parsed.idToken === 'string' && parsed.idToken.length > 0) {
          return {
            idToken: parsed.idToken,
            accessToken: parsed.accessToken ?? parsed.idToken,
            userId: parsed.userId ?? '',
            email: parsed.email ?? null,
          };
        }
      } catch {
        // Ignore malformed local storage
      }
      return null;
    },

    async signIn(email: string, password: string): Promise<SignInResult> {
      const result = await postLocalAuth<SignInResult>('/__local/auth/signin', {
        email,
        password,
      });
      if (result.status === 'AUTHENTICATED') {
        saveSession(result.session);
      }
      return result;
    },

    async completeNewPassword(challenge: unknown, newPassword: string): Promise<AuthSession> {
      const result = await postLocalAuth<{ session: AuthSession }>(
        '/__local/auth/complete-new-password',
        { challenge, newPassword },
      );
      saveSession(result.session);
      return result.session;
    },

    async forgotPassword(email: string): Promise<void> {
      await postLocalAuth('/__local/auth/forgot-password', { email });
    },

    async confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void> {
      await postLocalAuth('/__local/auth/confirm-forgot-password', {
        email,
        code,
        newPassword,
      });
    },

    signOut(): void {
      try {
        window.localStorage.removeItem(LOCAL_SESSION_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    },
  };
}

export function createCognitoAuthClient(): AuthClient {
  if (getAppConfig().localAuth) {
    return createLocalDevAuthClient();
  }

  const getPool = (): CognitoUserPool => {
    const { cognitoUserPoolId, cognitoClientId } = getAppConfig();
    if (!cognitoUserPoolId || !cognitoClientId) {
      throw new Error('Cognito environment configuration is missing.');
    }
    return new CognitoUserPool({
      UserPoolId: cognitoUserPoolId,
      ClientId: cognitoClientId,
    });
  };

  return {
    getCurrentSession(): Promise<AuthSession | null> {
      return new Promise((resolve) => {
        let pool: CognitoUserPool;
        try {
          pool = getPool();
        } catch {
          resolve(null);
          return;
        }
        const currentUser = pool.getCurrentUser();
        if (!currentUser) {
          resolve(null);
          return;
        }
        currentUser.getSession((err: Error | null, session: CognitoUserSession | null) => {
          if (err || !session || !session.isValid()) {
            resolve(null);
            return;
          }
          resolve(sessionToAuthSession(session));
        });
      });
    },

    signIn(email: string, password: string): Promise<SignInResult> {
      return new Promise((resolve, reject) => {
        const pool = getPool();
        const cognitoUser = new CognitoUser({
          Username: email.trim().toLowerCase(),
          Pool: pool,
        });
        const authDetails = new AuthenticationDetails({
          Username: email.trim().toLowerCase(),
          Password: password,
        });

        cognitoUser.authenticateUser(authDetails, {
          onSuccess(session) {
            resolve({
              status: 'AUTHENTICATED',
              session: sessionToAuthSession(session),
            });
          },
          onFailure(err: Error) {
            reject(err);
          },
          newPasswordRequired() {
            resolve({
              status: 'NEW_PASSWORD_REQUIRED',
              email: email.trim().toLowerCase(),
              challenge: cognitoUser,
            });
          },
        });
      });
    },

    completeNewPassword(challenge: unknown, newPassword: string): Promise<AuthSession> {
      return new Promise((resolve, reject) => {
        const cognitoUser = challenge as CognitoUser;
        cognitoUser.completeNewPasswordChallenge(
          newPassword,
          {},
          {
            onSuccess(session) {
              resolve(sessionToAuthSession(session));
            },
            onFailure(err: Error) {
              reject(err);
            },
          },
        );
      });
    },

    forgotPassword(email: string): Promise<void> {
      return new Promise((resolve, reject) => {
        const pool = getPool();
        const cognitoUser = new CognitoUser({
          Username: email.trim().toLowerCase(),
          Pool: pool,
        });
        cognitoUser.forgotPassword({
          onSuccess() {
            resolve();
          },
          onFailure(err: Error) {
            reject(err);
          },
        });
      });
    },

    confirmForgotPassword(email: string, code: string, newPassword: string): Promise<void> {
      return new Promise((resolve, reject) => {
        const pool = getPool();
        const cognitoUser = new CognitoUser({
          Username: email.trim().toLowerCase(),
          Pool: pool,
        });
        cognitoUser.confirmPassword(code.trim(), newPassword, {
          onSuccess() {
            resolve();
          },
          onFailure(err: Error) {
            reject(err);
          },
        });
      });
    },

    signOut(): void {
      try {
        const pool = getPool();
        const currentUser = pool.getCurrentUser();
        currentUser?.signOut();
      } catch {
        // Ignore if pool isn't configured in local dev/tests
      }
    },
  };
}
