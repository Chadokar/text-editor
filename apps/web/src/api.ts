export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function api<T>(url: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    ...options,
    headers: {
      ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  }).catch((error: unknown) => {
    if (error instanceof TypeError)
      throw new ApiError("The server can't be reached. Your edits are kept in this browser.", 0);
    throw error;
  });
  if (!response.ok) {
    const error = await response
      .json()
      .catch(() => ({ error: 'The server could not be reached.' }));
    throw new ApiError(error.error ?? 'The request failed.', response.status);
  }
  return response.status === 204 ? (undefined as T) : (response.json() as Promise<T>);
}
export const json = (method: string, body?: unknown): RequestInit => ({
  method,
  body: body === undefined ? undefined : JSON.stringify(body),
});
export const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Please try again.';
