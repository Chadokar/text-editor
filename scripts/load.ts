import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { assetIds, type DocumentRecord, type ExportRecord } from '@editor/shared';
import { buildApp } from '../apps/server/src/app';
import { inspectPdf } from './pdf-inspect';

process.env.EXPORT_CACHE = '0';
const directory = await mkdtemp(join(tmpdir(), 'studio-load-'));
const studio = await buildApp({ directory, logger: false });
let running = true;
try {
  const origin = await studio.app.listen({ port: 0, host: '127.0.0.1' });
  const sample = studio.db
    .prepare('SELECT * FROM documents WHERE title=?')
    .get('Product Operations Handbook') as DocumentRecord;
  const editDoc = studio.documents.create('Concurrent typing');
  for (const id of assetIds(sample.markdown).slice(0, 2)) {
    const edits = {
      version: 1,
      crop: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 },
      annotations: [
        {
          id: 'note',
          type: 'text',
          x: 0.1,
          y: 0.1,
          w: 0.4,
          h: 0.1,
          lines: ['Load test annotation'],
          fontSize: 0.025,
          strokeWidth: 0.003,
          color: '#7057d9',
          opacity: 1,
          z: 0,
        },
      ],
    };
    studio.db.prepare('UPDATE assets SET edits_json=? WHERE id=?').run(JSON.stringify(edits), id);
  }
  const latencies: number[] = [],
    memory: number[] = [];
  const started = performance.now();
  const saves = (async () => {
    let rev = 0;
    while (running) {
      const start = performance.now();
      const response = await fetch(`${origin}/api/documents/${editDoc.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rev, markdown: `# Still editing\n\nSave ${rev}` }),
      });
      assert.equal(response.status, 200);
      rev = ((await response.json()) as DocumentRecord).rev;
      latencies.push(performance.now() - start);
      memory.push(process.memoryUsage().rss);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  })();
  const jobs = await Promise.all(
    Array.from({ length: 12 }, async () => {
      const response = await fetch(`${origin}/api/documents/${sample.id}/exports`, {
        method: 'POST',
      });
      assert.equal(response.status, 202);
      return (await response.json()) as ExportRecord;
    }),
  );
  try {
    await Promise.all(
      jobs.map(async (job) => {
        const deadline = Date.now() + 300_000;
        while (Date.now() < deadline) {
          const response = await fetch(`${origin}/api/exports/${job.id}`),
            value = (await response.json()) as ExportRecord;
          assert.notEqual(value.status, 'failed', value.error ?? 'Export failed.');
          if (value.status === 'done') {
            const pdf = await fetch(`${origin}/api/exports/${job.id}/download`);
            assert.equal(pdf.status, 200);
            assert.ok((await pdf.arrayBuffer()).byteLength > 1000);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        throw new Error(`Export ${job.id} timed out.`);
      }),
    );
  } finally {
    running = false;
    await saves;
  }
  const maxLatency = Math.max(...latencies),
    peakRss = Math.max(...memory);
  assert.ok(latencies.length >= 5, 'Not enough concurrent saves were exercised.');
  assert.ok(maxLatency < 2000, `Save latency exceeded 2 seconds: ${maxLatency.toFixed(0)}ms`);
  assert.ok(peakRss < 1.5 * 1024 ** 3, 'Server RSS exceeded 1.5 GiB.');
  let verifiedFigures = 0;
  for (const job of jobs) {
    const result = studio.db.prepare('SELECT file_path FROM exports WHERE id=?').get(job.id) as {
      file_path: string;
    };
    const report = await inspectPdf(await readFile(result.file_path), {
      expectedImages: assetIds(sample.markdown).length,
      expectedText: ['Load test annotation'],
    });
    verifiedFigures += report.images.length;
  }
  console.log(
    JSON.stringify(
      {
        exports: jobs.length,
        successful: jobs.length,
        concurrentSaves: latencies.length,
        maxSaveLatencyMs: Math.round(maxLatency),
        meanSaveLatencyMs: Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length),
        peakServerRssMiB: Math.round(peakRss / 1024 ** 2),
        elapsedSeconds: Math.round((performance.now() - started) / 1000),
        cacheEnabled: false,
        verifiedFigures,
      },
      null,
      2,
    ),
  );
} finally {
  running = false;
  await studio.app.close();
  await rm(directory, { recursive: true, force: true });
}
