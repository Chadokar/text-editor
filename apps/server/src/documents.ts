import { randomUUID } from 'node:crypto';
import {
  assetIds,
  type DocumentRecord,
  type Snapshot,
  type Edits,
  type VersionRecord,
} from '@editor/shared';
import type { Store } from './db';
import type { Assets } from './assets';
import { HttpError } from './errors';

export class Documents {
  constructor(
    readonly db: Store,
    readonly assets: Assets,
  ) {}
  get(id: string): DocumentRecord {
    const doc = this.db.prepare('SELECT * FROM documents WHERE id=?').get(id) as
      | DocumentRecord
      | undefined;
    if (!doc) throw new HttpError(404, 'Document not found.');
    return doc;
  }
  create(title = 'Untitled document', markdown = ''): DocumentRecord {
    const id = randomUUID(),
      now = new Date().toISOString();
    this.db
      .prepare('INSERT INTO documents VALUES (?,?,?,0,?,?)')
      .run(id, title.trim() || 'Untitled document', markdown, now, now);
    return this.get(id);
  }
  snapshot(id: string): Snapshot {
    const doc = this.get(id);
    const assets: Record<string, Edits> = {};
    for (const id of assetIds(doc.markdown).sort()) {
      try {
        assets[id] = this.assets.get(id).edits;
      } catch {
        /* Missing images stay visible as placeholders. */
      }
    }
    return { title: doc.title, markdown: doc.markdown, assets };
  }
  version(id: string, label = 'Saved version'): VersionRecord {
    return this.db.transaction(() => {
      const snapshot = this.snapshot(id),
        edits = JSON.stringify(snapshot.assets);
      const previous = this.db
        .prepare('SELECT * FROM versions WHERE document_id=? ORDER BY rowid DESC LIMIT 1')
        .get(id) as VersionRecord | undefined;
      if (previous?.markdown === snapshot.markdown && previous.asset_edits_json === edits)
        return previous;
      const versionId = randomUUID();
      this.db
        .prepare('INSERT INTO versions VALUES (?,?,?,?,?,?)')
        .run(versionId, id, new Date().toISOString(), label, snapshot.markdown, edits);
      return this.db.prepare('SELECT * FROM versions WHERE id=?').get(versionId) as VersionRecord;
    })();
  }
  restore(id: string, versionId: string, rev: number): DocumentRecord {
    return this.db.transaction(() => {
      if (this.get(id).rev !== rev)
        throw new HttpError(
          409,
          'This document changed in another tab. Save a copy to keep your changes.',
        );
      const version = this.db
        .prepare('SELECT * FROM versions WHERE id=? AND document_id=?')
        .get(versionId, id) as VersionRecord | undefined;
      if (!version) throw new HttpError(404, 'Version not found.');
      this.version(id, 'Before restore');
      const edits = JSON.parse(version.asset_edits_json) as Record<string, Edits>;
      for (const [asset, value] of Object.entries(edits))
        this.db
          .prepare('UPDATE assets SET edits_json=?, edits_rev=edits_rev+1 WHERE id=?')
          .run(JSON.stringify(value), asset);
      this.db
        .prepare('UPDATE documents SET markdown=?, rev=rev+1, updated_at=? WHERE id=?')
        .run(version.markdown, new Date().toISOString(), id);
      return this.get(id);
    })();
  }
  duplicate(id: string): DocumentRecord {
    return this.db.transaction(() => {
      const doc = this.get(id);
      let markdown = doc.markdown;
      for (const asset of assetIds(markdown))
        markdown = markdown.replaceAll(
          `/assets/${asset}`,
          `/assets/${this.assets.clone(asset).id}`,
        );
      return this.create(`${doc.title} (copy)`, markdown);
    })();
  }
}
