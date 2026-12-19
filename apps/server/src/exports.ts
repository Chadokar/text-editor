import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, unlink, access } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import type { ExportRecord, Snapshot } from '@editor/shared';
import type { Store } from './db';
import type { Assets } from './assets';
import { hash } from './assets';
import { config } from './config';
import { renderSnapshot } from './html';

export type Job = ExportRecord & {
  content_hash: string;
  snapshot_json: string;
  file_path: string | null;
};
export class ExportQueue {
  private active = 0;
  private closed = false;
  private browser?: Promise<Browser>;
  private idle = new Set<Promise<void>>();
  readonly pages = new Map<string, string>();
  constructor(
    readonly db: Store,
    readonly assets: Assets,
    readonly origin: () => string,
  ) {
    db.prepare("UPDATE exports SET status='queued', attempts=0 WHERE status='running'").run();
  }
  enqueue(documentId: string, snapshot: Snapshot): Job {
    const id = randomUUID(),
      json = JSON.stringify(snapshot);
    this.db
      .prepare(
        "INSERT INTO exports (id,document_id,status,snapshot_json,content_hash,created_at) VALUES (?,?,'queued',?,?,?)",
      )
      .run(id, documentId, json, hash(json), new Date().toISOString());
    this.wake();
    return this.db.prepare('SELECT * FROM exports WHERE id=?').get(id) as Job;
  }
  wake() {
    setImmediate(() => this.pump());
  }
  private pump() {
    if (this.closed || !this.origin()) return;
    while (this.active < config.concurrency) {
      const job = this.db
        .prepare("SELECT * FROM exports WHERE status='queued' ORDER BY rowid LIMIT 1")
        .get() as Job | undefined;
      if (!job) break;
      this.db
        .prepare(
          "UPDATE exports SET status='running', started_at=?, attempts=attempts+1 WHERE id=?",
        )
        .run(new Date().toISOString(), job.id);
      this.active++;
      const task = this.run(job)
        .catch((error) => {
          const attempts = job.attempts + 1;
          this.db
            .prepare('UPDATE exports SET status=?, error=?, finished_at=? WHERE id=?')
            .run(
              attempts < 2 ? 'queued' : 'failed',
              error instanceof Error ? error.message.slice(0, 500) : 'Export failed.',
              new Date().toISOString(),
              job.id,
            );
        })
        .finally(() => {
          this.active--;
          this.idle.delete(task);
          this.pump();
        });
      this.idle.add(task);
    }
  }
  private async getBrowser() {
    if (!this.browser) {
      this.browser = chromium
        .launch({ headless: true, args: ['--disable-dev-shm-usage', '--font-render-hinting=none'] })
        .then((browser) => {
          browser.on('disconnected', () => {
            this.browser = undefined;
          });
          return browser;
        })
        .catch((error) => {
          this.browser = undefined;
          throw error;
        });
    }
    return this.browser;
  }
  private async run(job: Job) {
    await mkdir(join(this.assets.directory, 'exports'), { recursive: true });
    const file = join(this.assets.directory, 'exports', `${job.id}.pdf`);
    const cached = this.db
      .prepare("SELECT file_path FROM exports WHERE content_hash=? AND status='done' LIMIT 1")
      .get(job.content_hash) as { file_path: string } | undefined;
    if (
      process.env.EXPORT_CACHE !== '0' &&
      cached &&
      (await access(cached.file_path).then(
        () => true,
        () => false,
      ))
    ) {
      this.done(job.id, cached.file_path);
      return;
    }
    const browser = await this.getBrowser(),
      context = await browser.newContext({
        locale: 'en-US',
        timezoneId: 'UTC',
        deviceScaleFactor: 1,
      });
    const timeout = setTimeout(() => {
      void context.close();
    }, config.timeout);
    const token = randomUUID();
    try {
      const snapshot = JSON.parse(job.snapshot_json) as Snapshot;
      this.pages.set(token, await renderSnapshot(snapshot, this.assets));
      const page = await context.newPage();
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url());
        return url.origin === this.origin() || url.protocol === 'data:'
          ? route.continue()
          : route.abort();
      });
      await page.goto(`${this.origin()}/internal/print/${token}`, {
        waitUntil: 'networkidle',
        timeout: config.timeout,
      });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
        await Promise.all(
          [...document.querySelectorAll('svg image')].map(
            (element) =>
              new Promise<void>((resolve, reject) => {
                const image = new Image();
                image.onload = () => resolve();
                image.onerror = () => reject(new Error('Could not decode export image.'));
                image.src = element.getAttribute('href') ?? '';
              }),
          ),
        );
      });
      const bytes = await page.pdf({
        format: 'A4',
        margin: { top: '18mm', right: '18mm', bottom: '18mm', left: '18mm' },
        printBackground: true,
        preferCSSPageSize: true,
        tagged: true,
      });
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
      const fixedDate = new Date('2000-01-01T00:00:00.000Z');
      pdf.setCreationDate(fixedDate);
      pdf.setModificationDate(fixedDate);
      pdf.setProducer('Document Studio');
      pdf.setCreator('Document Studio');
      pdf.setTitle(snapshot.title);
      const digest = PDFHexString.of(job.content_hash.slice(0, 32));
      pdf.context.trailerInfo.ID = pdf.context.obj([digest, digest]);
      pdf.catalog.delete(PDFName.of('Metadata'));
      await writeFile(file, await pdf.save({ useObjectStreams: false }));
      this.done(job.id, file);
    } finally {
      clearTimeout(timeout);
      this.pages.delete(token);
      await context.close();
    }
  }
  private done(id: string, file: string) {
    this.db
      .prepare(
        "UPDATE exports SET status='done', file_path=?, error=NULL, finished_at=? WHERE id=?",
      )
      .run(file, new Date().toISOString(), id);
  }
  async cleanup() {
    const cutoff = new Date(Date.now() - config.retention).toISOString();
    const rows = this.db
      .prepare(
        "SELECT DISTINCT file_path FROM exports WHERE finished_at<? AND status IN ('done','failed')",
      )
      .all(cutoff) as { file_path: string | null }[];
    this.db
      .prepare("DELETE FROM exports WHERE finished_at<? AND status IN ('done','failed')")
      .run(cutoff);
    for (const row of rows)
      if (
        row.file_path &&
        !this.db.prepare('SELECT id FROM exports WHERE file_path=? LIMIT 1').get(row.file_path)
      )
        await unlink(row.file_path).catch(() => {});
  }
  async close() {
    this.closed = true;
    await Promise.all(this.idle);
    if (this.browser) await (await this.browser).close();
  }
  async bytes(job: Job) {
    return readFile(job.file_path!);
  }
}
