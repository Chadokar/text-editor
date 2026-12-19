import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { assetIds, type Annotation, type DocumentRecord, type Edits } from '@editor/shared';
import { buildApp } from './app';
import type { Job } from './exports';
import { inspectPdf } from '../../../scripts/pdf-inspect';

describe('PDF rendering and durable export queue', () => {
  let studio: Awaited<ReturnType<typeof buildApp>>, directory: string, sample: DocumentRecord;
  const oldCache = process.env.EXPORT_CACHE;
  beforeAll(async () => {
    process.env.EXPORT_CACHE = '0';
    directory = await mkdtemp(join(tmpdir(), 'studio-pdf-'));
    studio = await buildApp({ directory, logger: false });
    await studio.app.listen({ port: 0, host: '127.0.0.1' });
    sample = studio.db
      .prepare('SELECT * FROM documents WHERE title=?')
      .get('Product Operations Handbook') as DocumentRecord;
  });
  afterAll(async () => {
    if (oldCache === undefined) delete process.env.EXPORT_CACHE;
    else process.env.EXPORT_CACHE = oldCache;
    await studio?.app.close();
    if (directory) await rm(directory, { recursive: true, force: true });
  });
  async function wait(id: string): Promise<Job> {
    const deadline = Date.now() + 170_000;
    while (Date.now() < deadline) {
      const job = studio.db.prepare('SELECT * FROM exports WHERE id=?').get(id) as Job;
      if (job.status === 'failed') throw new Error(job.error ?? 'Export failed.');
      if (job.status === 'done') return job;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('Export timed out.');
  }
  it('exports all sample documents without split images or orphaned headings', async () => {
    const response = await studio.app.inject({
      method: 'POST',
      url: `/api/documents/${sample.id}/exports`,
    });
    expect(response.statusCode).toBe(202);
    const job = await wait(response.json().id);
    const report = await inspectPdf(await readFile(job.file_path!), {
      expectedImages: assetIds(sample.markdown).length,
      expectedText: ['SAML', 'Webhook', 'Checkout'],
    });
    expect(report.pages).toBeGreaterThan(3);
    expect(report.images.some((image) => image.width >= 3840)).toBe(true);
    const download = await studio.app.inject({
      method: 'GET',
      url: `/api/exports/${job.id}/download`,
    });
    expect(download.headers['content-type']).toContain('application/pdf');
  });
  it('keeps vector annotations selectable and freezes cropped edited snapshots', async () => {
    const id = assetIds(sample.markdown)[0],
      asset = studio.assets.get(id);
    const base: Annotation = {
      id: 'rectangle',
      type: 'rect',
      x: 0.15,
      y: 0.15,
      w: 0.3,
      h: 0.25,
      color: '#eb4774',
      strokeWidth: 0.003,
      z: 1,
      opacity: 1,
    };
    const edits: Edits = {
      version: 1,
      crop: { x: 0.1, y: 0.1, w: 0.7, h: 0.7 },
      annotations: [
        base,
        { ...base, id: 'redaction', type: 'blur', strength: 0.015, z: 0 },
        {
          ...base,
          id: 'label',
          type: 'text',
          y: 0.5,
          lines: ['Annotation proof'],
          fontSize: 0.025,
          z: 2,
        },
      ],
    };
    studio.db
      .prepare('UPDATE assets SET edits_json=?,edits_rev=edits_rev+1 WHERE id=?')
      .run(JSON.stringify(edits), id);
    const frozen = studio.documents.snapshot(sample.id),
      job = studio.queue.enqueue(sample.id, frozen);
    studio.db
      .prepare('UPDATE assets SET edits_json=? WHERE id=?')
      .run(JSON.stringify({ ...edits, annotations: [] }), id);
    const done = await wait(job.id);
    const report = await inspectPdf(await readFile(done.file_path!), {
      expectedImages: assetIds(sample.markdown).length,
      expectedText: ['Annotation proof'],
    });
    expect(report.text.join(' ')).toContain('Annotation proof');
    const derived = await studio.assets.derived(id, edits);
    const sharp = (await import('sharp')).default;
    const meta = await sharp(derived).metadata();
    expect(meta.width).toBe(Math.round(asset.width * 0.7));
    studio.db.prepare('UPDATE assets SET edits_json=? WHERE id=?').run(JSON.stringify(edits), id);
  });
  it('renders identical snapshots three times with caching disabled', async () => {
    const snapshot = studio.documents.snapshot(sample.id),
      bytes: Buffer[] = [],
      reports = [];
    for (let i = 0; i < 3; i++) {
      const job = await wait(studio.queue.enqueue(sample.id, snapshot).id),
        pdf = await readFile(job.file_path!);
      bytes.push(pdf);
      reports.push(
        await inspectPdf(pdf, { expectedImages: assetIds(sample.markdown).length, raster: true }),
      );
    }
    expect(reports[1]).toEqual(reports[0]);
    expect(reports[2]).toEqual(reports[0]);
    expect(bytes[1].equals(bytes[0])).toBe(true);
    expect(bytes[2].equals(bytes[0])).toBe(true);
  });
  it('keeps a reused file when cleanup expires the export it came from', async () => {
    delete process.env.EXPORT_CACHE;
    const { id } = studio.documents.create('Reused', 'Same content');
    const start = async () =>
      (await studio.app.inject({ method: 'POST', url: `/api/documents/${id}/exports` })).json().id;
    const first = await wait(await start());
    studio.db
      .prepare('UPDATE exports SET finished_at=? WHERE id=?')
      .run(new Date(0).toISOString(), first.id);
    const prepare = studio.db.prepare.bind(studio.db);
    let cleanup: Promise<void> | undefined;
    const spy = vi.spyOn(studio.db, 'prepare').mockImplementation((sql: string) => {
      // Cleanup starts while the new export is still checking the file on disk.
      if (sql.includes('content_hash=?')) queueMicrotask(() => (cleanup = studio.queue.cleanup()));
      return prepare(sql);
    });
    try {
      const second = await wait(await start());
      await cleanup;
      expect(second.file_path).toBe(first.file_path);
      const download = await studio.app.inject({
        method: 'GET',
        url: `/api/exports/${second.id}/download`,
      });
      expect(download.statusCode).toBe(200);
    } finally {
      spy.mockRestore();
      process.env.EXPORT_CACHE = '0';
    }
  });
  it('reuses completed exports and retries the original frozen snapshot', async () => {
    process.env.EXPORT_CACHE = '1';
    const snapshot = studio.documents.snapshot(sample.id);
    const first = await wait(studio.queue.enqueue(sample.id, snapshot).id);
    const second = await wait(studio.queue.enqueue(sample.id, snapshot).id);
    expect(second.file_path).toBe(first.file_path);
    const failed = studio.queue.enqueue(sample.id, snapshot);
    studio.db
      .prepare("UPDATE exports SET status='failed', error='Interrupted' WHERE id=?")
      .run(failed.id);
    studio.db.prepare('UPDATE documents SET markdown=? WHERE id=?').run('Later changes', sample.id);
    const response = await studio.app.inject({
      method: 'POST',
      url: `/api/exports/${failed.id}/retry`,
    });
    expect(response.statusCode).toBe(202);
    const retry = await wait(response.json().id);
    expect(JSON.parse(retry.snapshot_json)).toEqual(snapshot);
    expect((await readFile(retry.file_path!)).equals(await readFile(first.file_path!))).toBe(true);
    expect(
      (await studio.app.inject({ method: 'POST', url: `/api/exports/${retry.id}/retry` }))
        .statusCode,
    ).toBe(409);
    process.env.EXPORT_CACHE = '0';
  });
});
