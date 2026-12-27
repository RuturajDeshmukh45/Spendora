import type { ApiErrorDetail, ApiErrorResponse } from '@spendora/shared';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ||
  (typeof window !== 'undefined' &&
  window.location.hostname !== 'localhost' &&
  window.location.hostname !== '127.0.0.1'
    ? '/api/v1'
    : 'http://localhost:4000/api/v1');

export class SpendoraApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: ApiErrorDetail[],
    public readonly isNetworkOrTimeout = false,
  ) {
    super(message);
    this.name = 'SpendoraApiError';
  }
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return null;
}

const inFlightGets = new Map<string, Promise<unknown>>();

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  idempotencyKey?: string;
  timeoutMs?: number;
}

export async function apiRequest<T>(path: string, options: ApiRequestOptions = {}): Promise<T> {
  const method = options.method ?? 'GET';
  const url = `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  // Deduplicate concurrent identical GET requests (SRS Req #36)
  if (method === 'GET' && !options.signal) {
    const existing = inFlightGets.get(url);
    if (existing) {
      return existing as Promise<T>;
    }
  }

  const exec = async (): Promise<T> => {
    const controller = new AbortController();
    const timeoutMs = options.timeoutMs ?? 12000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const onExternalAbort = () => controller.abort();
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (method !== 'GET') {
      const csrf = readCookie('spendora_csrf');
      if (csrf) {
        headers['X-CSRF-Token'] = csrf;
      }
      if (options.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      }
    }

    try {
      const response = await fetch(url, {
        method,
        credentials: 'include',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      });

      const text = await response.text();
      const parsed = text ? (JSON.parse(text) as unknown) : null;

      if (!response.ok) {
        const errPayload = parsed as ApiErrorResponse | null;
        throw new SpendoraApiError(
          response.status,
          errPayload?.error?.code ?? 'INTERNAL_ERROR',
          errPayload?.error?.message ?? `Request failed with status ${response.status}`,
          errPayload?.error?.requestId,
          errPayload?.error?.details,
        );
      }

      return parsed as T;
    } catch (err) {
      if (err instanceof SpendoraApiError) {
        throw err;
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        if (options.signal?.aborted) {
          throw err;
        }
        throw new SpendoraApiError(
          504,
          'TIMEOUT',
          'The request timed out. Please check your connection and try again.',
          undefined,
          undefined,
          true,
        );
      }
      throw new SpendoraApiError(
        0,
        'NETWORK_ERROR',
        'Unable to reach the Spendora server. Check your connection or ensure the API is running.',
        undefined,
        undefined,
        true,
      );
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  };

  if (method === 'GET' && !options.signal) {
    const promise = exec().finally(() => {
      inFlightGets.delete(url);
    });
    inFlightGets.set(url, promise);
    return promise;
  }

  return exec();
}

export function createIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getExportDownloadUrl(jobId: string): string {
  return `${API_BASE_URL}/reports/export/${jobId}?download=true`;
}

export function getGoogleAuthUrl(): string {
  return `${API_BASE_URL}/auth/google`;
}
