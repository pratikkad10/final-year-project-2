import { errorText, safeDetail } from './errors';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status: number, code = 'REQUEST_FAILED', details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  const error = (payload as { error?: { message?: string; code?: string; details?: unknown } } | null)?.error;
  return new ApiError(
    error?.message ?? `Request failed with status ${response.status}`,
    response.status,
    error?.code ?? 'REQUEST_FAILED',
    error?.details,
  );
}

export async function refreshSession(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!response.ok) {
        accessToken = null;
        return null;
      }
      const data = (await response.json()) as { accessToken?: string };
      if (!data.accessToken) return null;
      accessToken = data.accessToken;
      return data.accessToken;
    } catch {
      accessToken = null;
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

interface ApiOptions extends Omit<RequestInit, 'body'> {
  json?: unknown;
  body?: BodyInit;
  auth?: boolean;
}

export async function fetchWithAuth(path: string, options: ApiOptions = {}): Promise<Response> {
  const { json, auth = true, headers, ...rest } = options;

  const build = (): Promise<Response> => {
    const finalHeaders = new Headers(headers);
    if (json !== undefined) finalHeaders.set('content-type', 'application/json');
    if (auth && accessToken) finalHeaders.set('authorization', `Bearer ${accessToken}`);
    return fetch(`${API_BASE}${path}`, {
      credentials: 'include',
      ...rest,
      headers: finalHeaders,
      body: json !== undefined ? JSON.stringify(json) : options.body,
    });
  };

  let response = await build();
  if (response.status === 401 && auth) {
    const token = await refreshSession();
    if (token) response = await build();
  }
  return response;
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const response = await fetchWithAuth(path, options);
  if (!response.ok) throw await toApiError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function apiBlob(path: string, options: ApiOptions = {}): Promise<Blob> {
  const response = await fetchWithAuth(path, options);
  if (!response.ok) throw await toApiError(response);
  return response.blob();
}

export interface StreamHandlers {
  onStart?: (data: Record<string, unknown>) => void;
  onStage?: (data: { stage?: string; message?: string }) => void;
  onToken?: (data: { text: string }) => void;
  onPartial?: (data: Record<string, unknown>) => void;
  onDone?: (data: Record<string, unknown>) => void;
  onError?: (message: string) => void;
}

/**
 * POSTs JSON and consumes a Server-Sent Events response.
 * Used for streaming AI answers without buffering the whole reply.
 */
export async function streamApi(
  path: string,
  body: unknown,
  handlers: StreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetchWithAuth(path, {
    method: 'POST',
    json: body,
    signal,
  });

  if (!response.ok) {
    const error = await toApiError(response);
    handlers.onError?.(errorText(error));
    return;
  }
  if (!response.body) {
    handlers.onError?.('Your browser could not stream this answer. Reload the page and try again.');
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const dispatch = (block: string) => {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
    } catch {
      return;
    }
    if (event === 'start') handlers.onStart?.(data);
    else if (event === 'stage') handlers.onStage?.({ stage: data.stage ? String(data.stage) : undefined, message: data.message ? String(data.message) : undefined });
    else if (event === 'token') handlers.onToken?.({ text: String(data.text ?? '') });
    else if (event === 'partial') handlers.onPartial?.(data);
    else if (event === 'done') handlers.onDone?.(data);
    else if (event === 'error')
      handlers.onError?.(safeDetail(data.message) ?? 'The assistant could not finish this answer. Please try again.');
  };

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) if (block.trim()) dispatch(block);
    }
    if (buffer.trim()) dispatch(buffer);
  } catch (err) {
    if ((err as Error).name !== 'AbortError') {
      handlers.onError?.(errorText(err, 'Your connection was interrupted. Please try again.'));
    }
  } finally {
    reader.releaseLock();
  }
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

/**
 * Browser-navigation URL that starts the OAuth authorization-code flow for a provider.
 * The backend redirects to the identity provider and sets a short-lived httpOnly
 * state cookie, so this must be a full navigation rather than fetch.
 */
export function oauthStartUrl(provider: 'google' | 'microsoft', redirect?: string): string {
  const query = redirect ? `?redirect=${encodeURIComponent(redirect)}` : '';
  return `${API_BASE}/auth/oauth/${provider}/start${query}`;
}
