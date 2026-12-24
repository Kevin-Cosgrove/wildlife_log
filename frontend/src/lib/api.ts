import { getAppConfig } from './config';

export interface MeResponse {
  user_id: string;
  email: string | null;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export async function apiFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> {
  const { apiEndpoint } = getAppConfig();
  if (!apiEndpoint) {
    throw new ApiError(0, 'CONFIG_MISSING', 'API endpoint is not configured.');
  }

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${apiEndpoint}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let code = 'API_ERROR';
    let message = `Request failed with status ${response.status}`;
    try {
      const payload = (await response.json()) as {
        error?: { code?: string; message?: string };
      };
      if (payload.error?.code) code = payload.error.code;
      if (payload.error?.message) message = payload.error.message;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(response.status, code, message);
  }

  return (await response.json()) as T;
}

export async function fetchMe(token: string): Promise<MeResponse> {
  return apiFetch<MeResponse>('/me', token, { method: 'GET' });
}
