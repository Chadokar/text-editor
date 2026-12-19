import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { emptyEdits, pixels, cropRect, type Asset, type Edits } from '@editor/shared';
import type { Store } from './db';
import { config } from './config';
import { HttpError } from './errors';

export type AssetRow = Asset & { blob_sha256: string; path: string; edits_json: string };
export const hash = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

export class Assets {
  private pending = new Map<string, Promise<string>>();
  constructor(
    readonly db: Store,
    readonly directory: string,
  ) {}
  get(id: string): AssetRow {
    const row = this.db
      .prepare(
        `SELECT a.*, b.width, b.height, b.mime, b.path FROM assets a
      JOIN blobs b ON b.sha256=a.blob_sha256 WHERE a.id=?`,
      )
      .get(id) as AssetRow | undefined;
    if (!row) throw new HttpError(404, 'Image not found.');
    return { ...row, edits: JSON.parse(row.edits_json) as Edits };
  }
  async upload(bytes: Buffer): Promise<Asset> {
    if (!bytes.length || bytes.length > config.uploadLimit)
      throw new HttpError(413, 'Image exceeds the upload limit.');
    let meta: sharp.Metadata;
    try {
      meta = await sharp(bytes, { limitInputPixels: config.pixelLimit }).metadata();
    } catch {
      throw new HttpError(400, 'This image is corrupt or too large to decode.');
    }
    if (
      !meta.format ||
      !['png', 'jpeg', 'webp', 'gif', 'avif', 'tiff'].includes(meta.format) ||
      !meta.width ||
      !meta.height ||
      (meta.pages ?? 1) > 1
    ) {
      throw new HttpError(415, 'Choose a static PNG, JPEG, WebP, AVIF, GIF, or TIFF image.');
    }
    const sha = hash(bytes),
      path = join(this.directory, 'blobs', sha);
    await mkdir(join(this.directory, 'blobs'), { recursive: true });
    if (!(await exists(path)))
      await writeFile(path, bytes, { flag: 'wx' }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
    const rotated = (meta.orientation ?? 1) >= 5;
    const width = rotated ? meta.height : meta.width,
      height = rotated ? meta.width : meta.height;
    const mime = `image/${meta.format === 'jpg' ? 'jpeg' : meta.format}`;
    this.db
      .prepare('INSERT OR IGNORE INTO blobs VALUES (?,?,?,?,?,?)')
      .run(sha, mime, width, height, bytes.length, path);
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO assets VALUES (?,?,?,0,?)')
      .run(id, sha, JSON.stringify(emptyEdits()), new Date().toISOString());
    return this.get(id);
  }
  clone(id: string): Asset {
    const asset = this.get(id),
      clone = randomUUID();
    this.db
      .prepare('INSERT INTO assets VALUES (?,?,?,0,?)')
      .run(clone, asset.blob_sha256, asset.edits_json, new Date().toISOString());
    return this.get(clone);
  }
  async preview(id: string): Promise<string> {
    const asset = this.get(id),
      key = `preview-${asset.blob_sha256}`;
    return this.cached(key, async () =>
      sharp(asset.path, { limitInputPixels: config.pixelLimit })
        .rotate()
        .resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
        .png()
        .toBuffer(),
    );
  }
  async derived(id: string, edits: Edits): Promise<string> {
    const asset = this.get(id);
    const blurs = edits.annotations.filter((a) => a.type === 'blur');
    const key = hash(JSON.stringify([asset.blob_sha256, edits.crop, blurs]));
    return this.cached(key, async () => {
      const original = await sharp(asset.path, { limitInputPixels: config.pixelLimit })
        .rotate()
        .png()
        .toBuffer();
      const overlays = await Promise.all(
        blurs.map(async (b) => {
          const r = pixels(b, asset);
          const left = Math.max(0, Math.floor(r.x)),
            top = Math.max(0, Math.floor(r.y));
          const width = Math.max(1, Math.min(asset.width - left, Math.ceil(r.w))),
            height = Math.max(1, Math.min(asset.height - top, Math.ceil(r.h)));
          const sigma = Math.min(1000, Math.max(0.3, (b.strength ?? 0.01) * asset.width));
          const pad = Math.ceil(sigma * 3),
            x = Math.max(0, left - pad),
            y = Math.max(0, top - pad);
          const w = Math.min(asset.width - x, width + left - x + pad),
            h = Math.min(asset.height - y, height + top - y + pad);
          const input = await sharp(original, { limitInputPixels: config.pixelLimit })
            .extract({ left: x, top: y, width: w, height: h })
            .blur(sigma)
            .extract({ left: left - x, top: top - y, width, height })
            .png()
            .toBuffer();
          return { input, left, top };
        }),
      );
      const redacted = overlays.length
        ? await sharp(original, { limitInputPixels: config.pixelLimit })
            .composite(overlays)
            .png()
            .toBuffer()
        : original;
      const c = pixels(cropRect(edits), asset);
      const left = Math.min(asset.width - 1, Math.floor(c.x)),
        top = Math.min(asset.height - 1, Math.floor(c.y));
      return sharp(redacted, { limitInputPixels: config.pixelLimit })
        .extract({
          left,
          top,
          width: Math.max(1, Math.min(asset.width - left, Math.round(c.w))),
          height: Math.max(1, Math.min(asset.height - top, Math.round(c.h))),
        })
        .png()
        .toBuffer();
    });
  }
  private async cached(key: string, make: () => Promise<Buffer>): Promise<string> {
    const file = join(this.directory, 'derived', `${key}.png`);
    if (await exists(file)) return file;
    const pending = this.pending.get(key);
    if (pending) return pending;
    const promise = (async () => {
      await mkdir(join(this.directory, 'derived'), { recursive: true });
      await writeFile(file, await make());
      return file;
    })();
    this.pending.set(key, promise);
    try {
      return await promise;
    } finally {
      this.pending.delete(key);
    }
  }
  async dataUrl(path: string): Promise<string> {
    return `data:image/png;base64,${(await readFile(path)).toString('base64')}`;
  }
}
