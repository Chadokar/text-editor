import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyEdits, type Asset, type DocumentRecord, type VersionRecord } from '@editor/shared';
import { buildApp } from './app';
import { renderSnapshot } from './html';

describe('local API', () => {
  let studio: Awaited<ReturnType<typeof buildApp>>, directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'document-studio-'));
    studio = await buildApp({ directory, seed: false, logger: false });
  });
  afterEach(async () => {
    await studio.app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const image = () =>
    sharp({ create: { width: 120, height: 80, channels: 3, background: '#aaaaaa' } })
      .png()
      .toBuffer();
  async function create(markdown = ''): Promise<DocumentRecord> {
    return (
      await studio.app.inject({
        method: 'POST',
        url: '/api/documents',
        payload: { title: 'Guide', markdown },
      })
    ).json();
  }
  async function upload(): Promise<Asset> {
    return (
      await studio.app.inject({
        method: 'POST',
        url: '/api/assets',
        headers: { 'content-type': 'application/octet-stream' },
        payload: await image(),
      })
    ).json();
  }
  it('persists document CRUD and rejects stale revisions without overwriting', async () => {
    const doc = await create('# Initial');
    const saved = await studio.app.inject({
      method: 'PUT',
      url: `/api/documents/${doc.id}`,
      payload: { rev: 0, markdown: '# Saved', title: 'Renamed' },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().rev).toBe(1);
    expect(
      (
        await studio.app.inject({
          method: 'PUT',
          url: `/api/documents/${doc.id}`,
          payload: { rev: 0, markdown: 'lost' },
        })
      ).statusCode,
    ).toBe(409);
    expect(studio.documents.get(doc.id).markdown).toBe('# Saved');
    expect((await studio.app.inject({ method: 'GET', url: '/api/documents' })).json()).toHaveLength(
      1,
    );
    expect(
      (await studio.app.inject({ method: 'DELETE', url: `/api/documents/${doc.id}` })).statusCode,
    ).toBe(204);
    expect(
      (await studio.app.inject({ method: 'GET', url: `/api/documents/${doc.id}` })).statusCode,
    ).toBe(404);
  });
  it('validates image bytes, deduplicates blobs and keeps asset edits independent', async () => {
    const [a, b] = await Promise.all([upload(), upload()]);
    expect(a.id).not.toBe(b.id);
    expect(studio.db.prepare('SELECT count(*) AS n FROM blobs').get()).toEqual({ n: 1 });
    const edits = { ...emptyEdits(), crop: { x: 0.1, y: 0.1, w: 0.6, h: 0.7 } };
    const saved = await studio.app.inject({
      method: 'PUT',
      url: `/api/assets/${a.id}/edits`,
      payload: { edits_rev: 0, edits },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json().edits_rev).toBe(1);
    expect(studio.assets.get(b.id).edits.crop).toBeNull();
    expect(
      (
        await studio.app.inject({
          method: 'PUT',
          url: `/api/assets/${a.id}/edits`,
          payload: { edits_rev: 0, edits },
        })
      ).statusCode,
    ).toBe(409);
    expect(
      (
        await studio.app.inject({
          method: 'PUT',
          url: `/api/assets/${a.id}/edits`,
          payload: { edits_rev: 1, edits: { ...edits, crop: { x: 0.9, y: 0, w: 1, h: 1 } } },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await studio.app.inject({
          method: 'POST',
          url: '/api/assets',
          headers: { 'content-type': 'application/octet-stream' },
          payload: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'),
        })
      ).statusCode,
    ).toBe(415);
    expect(
      (await studio.app.inject({ method: 'GET', url: `/assets/${a.id}` })).headers['content-type'],
    ).toContain('image/png');
    const clone = (
      await studio.app.inject({ method: 'POST', url: `/api/assets/${a.id}/clone` })
    ).json<Asset>();
    expect(clone.edits).toEqual(edits);
    expect(clone.id).not.toBe(a.id);
  });
  it('restores both markdown and image edits and snapshots before restore', async () => {
    const asset = await upload(),
      doc = await create(`![image](/assets/${asset.id})`);
    const version = (
      await studio.app.inject({
        method: 'POST',
        url: `/api/documents/${doc.id}/versions`,
        payload: { label: 'Original' },
      })
    ).json<VersionRecord>();
    const same = studio.documents.version(doc.id, 'Duplicate');
    expect(same.id).toBe(version.id);
    await studio.app.inject({
      method: 'PUT',
      url: `/api/documents/${doc.id}`,
      payload: { rev: 0, markdown: `Changed\n\n${doc.markdown}` },
    });
    await studio.app.inject({
      method: 'PUT',
      url: `/api/assets/${asset.id}/edits`,
      payload: { edits_rev: 0, edits: { ...emptyEdits(), crop: { x: 0, y: 0, w: 0.5, h: 0.5 } } },
    });
    const restored = await studio.app.inject({
      method: 'POST',
      url: `/api/documents/${doc.id}/versions/${version.id}/restore`,
      payload: { rev: 1 },
    });
    expect(restored.json().markdown).toBe(doc.markdown);
    expect(studio.assets.get(asset.id).edits.crop).toBeNull();
    const versions = (
      await studio.app.inject({ method: 'GET', url: `/api/documents/${doc.id}/versions` })
    ).json<VersionRecord[]>();
    expect(versions[0].label).toBe('Before restore');
    expect(versions).toHaveLength(2);
    const copy = studio.documents.duplicate(doc.id);
    expect(copy.markdown).not.toBe(doc.markdown);
    expect(copy.markdown).not.toContain(asset.id);
  });
  it('keeps the state replaced by text and image edits without waiting for an idle page', async () => {
    const asset = await upload(),
      doc = await create(`Imported\n\n![image](/assets/${asset.id})`);
    const crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
    const write = (rev: number, markdown: string) =>
      studio.app.inject({
        method: 'PUT',
        url: `/api/documents/${doc.id}`,
        payload: { rev, markdown: `${markdown}\n\n${doc.markdown}` },
      });
    const versions = () =>
      studio.db
        .prepare('SELECT * FROM versions WHERE document_id=? ORDER BY rowid')
        .all(doc.id) as VersionRecord[];
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    const pause = () =>
      studio.db.prepare('UPDATE documents SET updated_at=? WHERE id=?').run(minutesAgo(2), doc.id);

    await write(0, 'First');
    await write(1, 'Second');
    expect(versions()).toMatchObject([{ label: 'Original document', markdown: doc.markdown }]);

    pause();
    await studio.app.inject({
      method: 'PUT',
      url: `/api/assets/${asset.id}/edits`,
      payload: { edits_rev: 0, edits: { ...emptyEdits(), crop } },
    });
    expect(versions()).toHaveLength(2);
    expect(versions()[1].markdown).toContain('Second');
    expect(JSON.parse(versions()[1].asset_edits_json)[asset.id].crop).toBeNull();

    studio.db.prepare('UPDATE versions SET created_at=?').run(minutesAgo(6));
    await write(2, 'Third');
    expect(versions()).toHaveLength(3);
    expect(JSON.parse(versions()[2].asset_edits_json)[asset.id].crop).toEqual(crop);

    pause();
    expect((await write(2, 'Stale')).statusCode).toBe(409);
    expect(versions()).toHaveLength(3);
  });
  it('leaves an image alone when another document only mentions its address', async () => {
    const asset = await upload();
    const owner = await create(`![image](/assets/${asset.id})`);
    const other = await create(`Mentions \`/assets/${asset.id}\` in text`);
    const crop = { x: 0, y: 0, w: 0.5, h: 0.5 };
    const version = studio.documents.version(other.id);
    expect(version.asset_edits_json).toBe('{}');
    // Versions saved earlier may still carry edits for a mentioned image.
    studio.db
      .prepare('UPDATE versions SET asset_edits_json=? WHERE id=?')
      .run(JSON.stringify({ [asset.id]: emptyEdits() }), version.id);
    studio.db
      .prepare('UPDATE documents SET updated_at=?')
      .run(new Date(Date.now() - 120_000).toISOString());
    const before = studio.documents.get(other.id);
    await studio.app.inject({
      method: 'PUT',
      url: `/api/assets/${asset.id}/edits`,
      payload: { edits_rev: 0, edits: { ...emptyEdits(), crop } },
    });
    expect(studio.documents.get(other.id)).toEqual(before);
    expect(studio.documents.get(owner.id).updated_at).not.toBe(before.updated_at);
    studio.documents.restore(other.id, version.id, 0);
    expect(studio.assets.get(asset.id).edits.crop).toEqual(crop);
  });
  it('prints line breaks inside paragraphs and lists', async () => {
    const html = await renderSnapshot(
      { title: 'Guide', markdown: 'First\\\nsecond\n\n* Item\\\n  more', assets: {} },
      studio.assets,
    );
    expect(html).toMatch(/First<br>\s*second/);
    expect(html).toMatch(/Item<br>\s*more/);
  });
  it('prints edited images from headings and tables below their text', async () => {
    const { id } = await upload();
    const note = {
      id: 'note',
      type: 'text' as const,
      ...{ x: 0.3, y: 0.3, w: 0.2, h: 0.1, z: 0 },
      ...{ fontSize: 0.03, strokeWidth: 0.003, color: '#d92d20', opacity: 1 },
      lines: ['Important'],
    };
    const image = `![image](/assets/${id})`;
    const html = await renderSnapshot(
      {
        title: 'Guide',
        markdown: `# Heading ${image}\n\n| A |\n| --- |\n| cell ${image} |`,
        assets: { [id]: { ...emptyEdits(), annotations: [note] } },
      },
      studio.assets,
    );
    const body = html.slice(html.indexOf('<body>'));
    expect(body).not.toContain('<img');
    expect(body.match(/Important/g)).toHaveLength(2);
    expect(body).toMatch(/Heading<\/h1>\s*<figure[^]*<\/figure>\s*<table>[^]*cell<\/td>/);
    expect(body).toMatch(/<\/table>\s*<figure/);
  });
  it('rejects invalid payloads and cross-origin mutations with JSON errors', async () => {
    expect(
      (await studio.app.inject({ method: 'POST', url: '/api/documents', payload: { title: 123 } }))
        .statusCode,
    ).toBe(400);
    expect(
      (
        await studio.app.inject({
          method: 'POST',
          url: '/api/documents',
          headers: { origin: 'https://evil.example' },
          payload: {},
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (await studio.app.inject({ method: 'GET', url: '/internal/print/unknown' })).statusCode,
    ).toBe(404);
  });
  it('requeues a persisted running export after a restart', async () => {
    const doc = await create('# Recoverable export');
    const job = studio.queue.enqueue(doc.id, studio.documents.snapshot(doc.id));
    studio.db.prepare("UPDATE exports SET status='running', attempts=1 WHERE id=?").run(job.id);
    await studio.app.close();
    studio = await buildApp({ directory, seed: false, logger: false });
    expect(studio.db.prepare('SELECT status,attempts FROM exports WHERE id=?').get(job.id)).toEqual(
      { status: 'queued', attempts: 0 },
    );
  });
  it('bakes blur with surrounding pixels while preserving the original and outside region', async () => {
    const width = 100,
      height = 80,
      raw = Buffer.alloc(width * height * 3, 255);
    for (let y = 0; y < height; y++) raw.fill(0, y * width * 3, (y * width + 50) * 3);
    const original = await sharp(raw, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer();
    const asset = await studio.assets.upload(original);
    const derived = await studio.assets.derived(asset.id, {
      version: 1,
      crop: null,
      annotations: [
        {
          id: 'redaction',
          type: 'blur',
          x: 0.5,
          y: 0.25,
          w: 0.4,
          h: 0.5,
          strength: 0.05,
          color: '#000000',
          strokeWidth: 0.003,
          opacity: 1,
          z: 0,
        },
      ],
    });
    const result = await sharp(derived).removeAlpha().raw().toBuffer();
    expect(result[(40 * width + 50) * 3]).toBeGreaterThan(50);
    expect(result[(40 * width + 50) * 3]).toBeLessThan(240);
    expect(result[(40 * width + 45) * 3]).toBe(0);
    expect((await readFile(studio.assets.get(asset.id).path)).equals(original)).toBe(true);
  });
});
