import Fastify from 'fastify';
import { readFile } from 'node:fs/promises';
import { join, extname, resolve, sep } from 'node:path';
import { validateEdits } from '@editor/shared';
import { openDatabase } from './db';
import { Assets } from './assets';
import { Documents } from './documents';
import { config, root } from './config';
import { HttpError, record, revision, text } from './errors';
import { ExportQueue, type Job } from './exports';
import { seed } from './seed';

export async function buildApp(
  options: { directory?: string; seed?: boolean; logger?: boolean } = {},
) {
  const app = Fastify({ logger: options.logger ?? true, bodyLimit: config.uploadLimit * 2 });
  const db = openDatabase(options.directory ?? config.data);
  const assets = new Assets(db, options.directory ?? config.data),
    documents = new Documents(db, assets);
  const queue = new ExportQueue(db, assets, () => {
    const address = app.server.address();
    return address && typeof address !== 'string' ? `http://127.0.0.1:${address.port}` : '';
  });
  const findJob = (id: string) => {
    const job = db.prepare('SELECT * FROM exports WHERE id=?').get(id) as Job | undefined;
    if (!job) throw new HttpError(404, 'Export not found.');
    return job;
  };
  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: config.uploadLimit },
    (_req, body, done) => done(null, body),
  );
  app.setErrorHandler((error, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) request.log.error(error);
    void reply
      .code(status)
      .send({ error: status >= 500 ? 'Something went wrong. Please try again.' : error.message });
  });
  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    const origin = request.headers.origin;
    if (
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
      origin &&
      origin !== `http://${request.headers.host}` &&
      origin !== `https://${request.headers.host}`
    )
      throw new HttpError(403, 'Cross-origin changes are not allowed.');
  });
  app.get('/api/health', async () => ({ ok: true, memory: process.memoryUsage().rss }));
  app.get('/api/config', async () => ({ uploadLimit: config.uploadLimit }));
  app.get('/api/documents', async () =>
    db
      .prepare(
        'SELECT id,title,rev,created_at,updated_at FROM documents ORDER BY updated_at DESC, rowid DESC',
      )
      .all(),
  );
  app.post('/api/documents', async (request, reply) => {
    const body = record(request.body);
    return reply
      .code(201)
      .send(
        documents.create(
          body.title === undefined ? undefined : text(body.title, 'title', 200),
          body.markdown === undefined ? '' : text(body.markdown, 'markdown'),
        ),
      );
  });
  app.get<{ Params: { id: string } }>('/api/documents/:id', async (request) =>
    documents.get(request.params.id),
  );
  app.put<{ Params: { id: string } }>('/api/documents/:id', async (request) => {
    const body = record(request.body),
      rev = revision(body.rev),
      old = documents.get(request.params.id);
    const title =
      body.title === undefined
        ? old.title
        : text(body.title, 'title', 200).trim() || 'Untitled document';
    const markdown = body.markdown === undefined ? old.markdown : text(body.markdown, 'markdown');
    const result = db
      .prepare(
        'UPDATE documents SET title=?,markdown=?,rev=rev+1,updated_at=? WHERE id=? AND rev=?',
      )
      .run(title, markdown, new Date().toISOString(), old.id, rev);
    if (!result.changes)
      throw new HttpError(
        409,
        'This document changed in another tab. Your changes are kept here. Save a copy to continue.',
      );
    return documents.get(old.id);
  });
  app.delete<{ Params: { id: string } }>('/api/documents/:id', async (request, reply) => {
    documents.get(request.params.id);
    db.prepare('DELETE FROM documents WHERE id=?').run(request.params.id);
    return reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>('/api/documents/:id/duplicate', async (request, reply) =>
    reply.code(201).send(documents.duplicate(request.params.id)),
  );
  app.post('/api/assets', async (request, reply) => {
    if (!Buffer.isBuffer(request.body))
      throw new HttpError(415, 'Send image bytes as application/octet-stream.');
    return reply.code(201).send(await assets.upload(request.body));
  });
  app.get<{ Params: { id: string } }>('/api/assets/:id', async (request) => {
    const { id, width, height, mime, edits, edits_rev } = assets.get(request.params.id);
    return { id, width, height, mime, edits, edits_rev };
  });
  app.post<{ Params: { id: string } }>('/api/assets/:id/clone', async (request, reply) =>
    reply.code(201).send(assets.clone(request.params.id)),
  );
  app.put<{ Params: { id: string } }>('/api/assets/:id/edits', async (request) => {
    const body = record(request.body),
      rev = revision(body.edits_rev);
    if (!validateEdits(body.edits)) throw new HttpError(400, 'Invalid image edits.');
    assets.get(request.params.id);
    const result = db
      .prepare('UPDATE assets SET edits_json=?,edits_rev=edits_rev+1 WHERE id=? AND edits_rev=?')
      .run(JSON.stringify(body.edits), request.params.id, rev);
    if (!result.changes)
      throw new HttpError(
        409,
        'This image changed elsewhere. Your edits are kept here; retry after resolving the conflict.',
      );
    const { id, width, height, mime, edits, edits_rev } = assets.get(request.params.id);
    return { id, width, height, mime, edits, edits_rev };
  });
  app.get<{ Params: { id: string } }>('/assets/:id', async (request, reply) =>
    reply
      .type('image/png')
      .header('Cache-Control', 'public, max-age=31536000, immutable')
      .send(await readFile(await assets.preview(request.params.id))),
  );
  app.get<{ Params: { id: string } }>('/api/documents/:id/versions', async (request) => {
    documents.get(request.params.id);
    return db
      .prepare(
        'SELECT id,document_id,created_at,label FROM versions WHERE document_id=? ORDER BY rowid DESC',
      )
      .all(request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/documents/:id/versions', async (request, reply) => {
    const body = record(request.body ?? {});
    return reply
      .code(201)
      .send(
        documents.version(
          request.params.id,
          body.label === undefined ? undefined : text(body.label, 'label', 200),
        ),
      );
  });
  app.get<{ Params: { id: string; version: string } }>(
    '/api/documents/:id/versions/:version',
    async (request) => {
      const version = db
        .prepare('SELECT * FROM versions WHERE id=? AND document_id=?')
        .get(request.params.version, request.params.id);
      if (!version) throw new HttpError(404, 'Version not found.');
      return version;
    },
  );
  app.post<{ Params: { id: string; version: string } }>(
    '/api/documents/:id/versions/:version/restore',
    async (request) =>
      documents.restore(
        request.params.id,
        request.params.version,
        revision(record(request.body).rev),
      ),
  );
  app.get<{ Params: { id: string } }>('/api/documents/:id/exports', async (request) => {
    documents.get(request.params.id);
    return db
      .prepare(
        "SELECT id,document_id,status,error,attempts,created_at,json_extract(snapshot_json,'$.title') AS title FROM exports WHERE document_id=? ORDER BY rowid DESC LIMIT 20",
      )
      .all(request.params.id);
  });
  app.post<{ Params: { id: string } }>('/api/documents/:id/exports', async (request, reply) => {
    const snapshot = documents.snapshot(request.params.id);
    const { id, document_id, status, error, attempts, created_at } = queue.enqueue(
      request.params.id,
      snapshot,
    );
    return reply
      .code(202)
      .send({ id, document_id, status, error, attempts, created_at, title: snapshot.title });
  });
  app.get<{ Params: { id: string } }>('/api/exports/:id', async (request) => {
    const { id, document_id, status, error, attempts, created_at, snapshot_json } = findJob(
      request.params.id,
    );
    return {
      id,
      document_id,
      status,
      error,
      attempts,
      created_at,
      title: (JSON.parse(snapshot_json) as { title: string }).title,
    };
  });
  app.post<{ Params: { id: string } }>('/api/exports/:id/retry', async (request, reply) => {
    const previous = findJob(request.params.id);
    if (previous.status !== 'failed')
      throw new HttpError(409, 'Only failed exports can be retried.');
    const snapshot = JSON.parse(previous.snapshot_json) as import('@editor/shared').Snapshot;
    const { id, document_id, status, error, attempts, created_at } = queue.enqueue(
      previous.document_id,
      snapshot,
    );
    return reply
      .code(202)
      .send({ id, document_id, status, error, attempts, created_at, title: snapshot.title });
  });
  app.get<{ Params: { id: string } }>('/api/exports/:id/download', async (request, reply) => {
    const job = findJob(request.params.id);
    if (job.status !== 'done') throw new HttpError(409, 'The PDF is not ready yet.');
    const title =
      (JSON.parse(job.snapshot_json) as { title: string }).title
        .replace(/[^a-zA-Z0-9 _-]/g, '')
        .trim()
        .slice(0, 80) || 'document';
    return reply
      .type('application/pdf')
      .header('Content-Disposition', `attachment; filename="${title}.pdf"`)
      .send(await queue.bytes(job));
  });
  app.get<{ Params: { token: string } }>('/internal/print/:token', async (request, reply) => {
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip))
      throw new HttpError(403, 'Local access only.');
    const html = queue.pages.get(request.params.token);
    if (!html) throw new HttpError(404, 'Print page expired.');
    queue.pages.delete(request.params.token);
    return reply.type('text/html').send(html);
  });
  const types: Record<string, string> = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.ttf': 'font/ttf',
    '.woff2': 'font/woff2',
    '.json': 'application/json',
  };
  app.get<{ Params: { '*': string } }>('/fonts/*', async (request, reply) => {
    const file = resolve(root, 'public/fonts', request.params['*']);
    if (!file.startsWith(resolve(root, 'public/fonts') + sep))
      throw new HttpError(404, 'File not found.');
    try {
      return reply
        .type(types[extname(file)] ?? 'application/octet-stream')
        .header('Cache-Control', 'public, max-age=86400')
        .send(await readFile(file));
    } catch {
      throw new HttpError(404, 'Font not found.');
    }
  });
  app.setNotFoundHandler(async (request, reply) => {
    if (
      request.url.startsWith('/api/') ||
      request.url.startsWith('/assets/') ||
      request.method !== 'GET'
    )
      return reply.code(404).send({ error: 'Not found.' });
    const base = resolve(root, 'apps/web/dist');
    const path = resolve(base, `.${decodeURIComponent(request.url.split('?')[0])}`);
    if (path !== base && !path.startsWith(base + sep))
      return reply.code(404).send({ error: 'Not found.' });
    try {
      return reply
        .type(types[extname(path)] ?? 'application/octet-stream')
        .send(await readFile(path));
    } catch {
      return reply.type('text/html').send(await readFile(join(base, 'index.html')));
    }
  });
  let retentionTimer: ReturnType<typeof setInterval> | undefined;
  app.addHook('onListen', async () => {
    await queue.cleanup();
    queue.wake();
    retentionTimer = setInterval(
      () => {
        void queue.cleanup().catch((error) => app.log.error(error));
      },
      Math.min(config.retention, 3600_000),
    );
    retentionTimer.unref();
  });
  app.addHook('onClose', async () => {
    clearInterval(retentionTimer);
    await queue.close();
    db.close();
  });
  if (options.seed !== false) await seed(documents);
  return { app, db, assets, documents, queue };
}
