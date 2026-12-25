import type { ErrorResponse } from '../shared/api';

export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/${path}`, init);
  } catch {
    throw new ApiError("Can't reach Reddit. Check your connection.", 0);
  }
  const body = (await response.json().catch(() => undefined)) as
    T | ErrorResponse | undefined;
  if (response.ok && body !== undefined) return body as T;
  const message = (body as ErrorResponse | undefined)?.error;
  throw new ApiError(
    message ?? 'Something went wrong. Try again.',
    response.status
  );
}

export const get = <T>(path: string): Promise<T> => request<T>(path);
export const post = <T>(path: string, body: object = {}): Promise<T> =>
  request<T>(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';
