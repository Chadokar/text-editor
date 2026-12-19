import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../../', import.meta.url));
export function integer(value: string | undefined, fallback: number, max: number): number {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 && n <= max ? n : fallback;
}
export const config = {
  data: resolve(root, process.env.DATA_DIR ?? 'data'),
  uploadLimit: integer(process.env.UPLOAD_LIMIT_MB, 30, 100) * 1024 * 1024,
  pixelLimit: integer(process.env.IMAGE_PIXEL_LIMIT, 300_000_000, 1_000_000_000),
  concurrency: integer(process.env.EXPORT_CONCURRENCY, 3, 8),
  timeout: integer(process.env.EXPORT_TIMEOUT_MS, 120_000, 600_000),
  retention: integer(process.env.EXPORT_RETENTION_HOURS, 168, 8760) * 3600_000,
};
