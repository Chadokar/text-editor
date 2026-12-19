export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new HttpError(400, 'Expected a JSON object.');
  return value as Record<string, unknown>;
}
export function text(value: unknown, field: string, max = 2_000_000): string {
  if (typeof value !== 'string' || value.length > max)
    throw new HttpError(400, `Invalid ${field}.`);
  return value;
}
export function revision(value: unknown): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0)
    throw new HttpError(400, 'A valid revision is required.');
  return value as number;
}
