import {
  type Asset,
  type DocumentRecord,
  type Edits,
  assetIds,
  validateEdits,
} from '@editor/shared';
import { api, ApiError, json, message } from './api';

export type SaveStatus = 'Saved' | 'Saving' | 'Save failed' | 'Conflict';
type Draft = { markdown: string; title: string; rev: number };
const draftKey = (id: string) => `studio-document-${id}`;
function storeDraft(id: string, value: Draft | null) {
  try {
    if (value) localStorage.setItem(draftKey(id), JSON.stringify(value));
    else localStorage.removeItem(draftKey(id));
  } catch {
    /* Server saves still work when browser storage is full. */
  }
}
export function readDraft(doc: DocumentRecord): Draft | undefined {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(doc.id)) ?? 'null');
    if (
      draft &&
      typeof draft.markdown === 'string' &&
      typeof draft.title === 'string' &&
      Number.isSafeInteger(draft.rev)
    )
      return draft;
  } catch {
    /* An invalid recovery draft must not prevent opening a document. */
  }
}

export class DocumentSave {
  title: string;
  rev: number;
  status: SaveStatus = 'Saved';
  error = '';
  private generation = 0;
  private savedGeneration = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  constructor(
    readonly doc: DocumentRecord,
    readonly markdown: () => string,
    readonly notify: () => void,
  ) {
    this.title = doc.title;
    this.rev = doc.rev;
  }
  changed() {
    this.generation++;
    clearTimeout(this.timer);
    if (this.status !== 'Conflict') this.status = 'Saving';
    this.notify();
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 600);
  }
  async flush(keepalive = false): Promise<void> {
    clearTimeout(this.timer);
    if (keepalive && this.generation !== this.savedGeneration)
      storeDraft(this.doc.id, { markdown: this.markdown(), title: this.title, rev: this.rev });
    if (this.pending) {
      await this.pending;
      if (this.generation !== this.savedGeneration) return this.flush(keepalive);
      return;
    }
    if (this.generation === this.savedGeneration) return;
    const draft = { markdown: this.markdown(), title: this.title, rev: this.rev };
    storeDraft(this.doc.id, draft);
    if (this.status === 'Conflict') throw new Error(this.error);
    const generation = this.generation;
    this.status = 'Saving';
    this.notify();
    this.pending = api<DocumentRecord>(`/api/documents/${this.doc.id}`, {
      ...json('PUT', draft),
      keepalive,
    })
      .then((saved) => {
        this.rev = saved.rev;
        this.savedGeneration = generation;
        if (this.generation === generation) {
          this.status = 'Saved';
          storeDraft(this.doc.id, null);
        } else
          storeDraft(this.doc.id, { markdown: this.markdown(), title: this.title, rev: this.rev });
        this.error = '';
        this.notify();
      })
      .catch((error) => {
        this.status =
          error instanceof ApiError && error.status === 409 ? 'Conflict' : 'Save failed';
        this.error = message(error);
        this.notify();
        throw error;
      })
      .finally(() => {
        this.pending = undefined;
      });
    await this.pending;
    if (this.generation !== this.savedGeneration) return this.flush(keepalive);
  }
  recover(draft: Draft) {
    this.title = draft.title;
    this.changed();
    if (draft.rev !== this.rev) {
      this.status = 'Conflict';
      this.error = 'A recovered draft differs from the server version. Save a copy to keep it.';
      this.notify();
    }
  }
  destroy() {
    clearTimeout(this.timer);
  }
}

export class ImageSave {
  status: SaveStatus = 'Saved';
  error = '';
  private generation = 0;
  private savedGeneration = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private listeners = new Set<() => void>();
  constructor(public asset: Asset) {
    try {
      const draft = JSON.parse(localStorage.getItem(`studio-image-${asset.id}`) ?? 'null');
      if (validateEdits(draft?.edits) && draft.edits_rev === asset.edits_rev) {
        this.asset = { ...asset, edits: draft.edits };
        this.generation++;
        this.status = 'Saving';
      } else if (validateEdits(draft?.edits)) {
        this.asset = { ...asset, edits: draft.edits };
        this.generation++;
        this.status = 'Conflict';
        this.error = 'Recovered image edits differ from the server. Save an independent copy.';
      }
    } catch {
      /* Corrupt local drafts are ignored. */
    }
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private notify() {
    this.listeners.forEach((listener) => listener());
  }
  change(edits: Edits) {
    this.asset = { ...this.asset, edits };
    this.generation++;
    if (this.status !== 'Conflict') this.status = 'Saving';
    try {
      localStorage.setItem(
        `studio-image-${this.asset.id}`,
        JSON.stringify({ edits, edits_rev: this.asset.edits_rev }),
      );
    } catch {
      /* Server saves remain available. */
    }
    this.notify();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush().catch(() => {});
    }, 600);
  }
  async flush(keepalive = false): Promise<void> {
    clearTimeout(this.timer);
    if (this.pending) {
      await this.pending;
      if (this.generation !== this.savedGeneration) return this.flush(keepalive);
      return;
    }
    if (this.generation === this.savedGeneration) return;
    if (this.status === 'Conflict') throw new Error(this.error);
    const generation = this.generation;
    this.pending = api<Asset>(`/api/assets/${this.asset.id}/edits`, {
      ...json('PUT', { edits: this.asset.edits, edits_rev: this.asset.edits_rev }),
      keepalive,
    })
      .then((saved) => {
        this.asset = { ...this.asset, edits_rev: saved.edits_rev };
        this.savedGeneration = generation;
        if (generation === this.generation) {
          this.status = 'Saved';
          try {
            localStorage.removeItem(`studio-image-${this.asset.id}`);
          } catch {
            /* No recovery entry needs to be removed. */
          }
        } else {
          try {
            localStorage.setItem(
              `studio-image-${this.asset.id}`,
              JSON.stringify({ edits: this.asset.edits, edits_rev: this.asset.edits_rev }),
            );
          } catch {
            /* A full browser store does not block server saves. */
          }
        }
        this.error = '';
        this.notify();
      })
      .catch((error) => {
        this.status =
          error instanceof ApiError && error.status === 409 ? 'Conflict' : 'Save failed';
        this.error = message(error);
        this.notify();
        throw error;
      })
      .finally(() => {
        this.pending = undefined;
      });
    await this.pending;
    if (generation !== this.generation) return this.flush(keepalive);
  }
}
const images = new Map<string, ImageSave>();
export const imageSave = (id: string) => images.get(id);
export async function loadImages(markdown: string, refresh = false) {
  await Promise.all(
    assetIds(markdown).map(async (id) => {
      if (!refresh && images.has(id)) return;
      try {
        images.set(id, new ImageSave(await api<Asset>(`/api/assets/${id}`)));
      } catch {
        /* Missing assets are rendered as placeholders. */
      }
    }),
  );
}
export function cacheImage(asset: Asset) {
  const controller = new ImageSave(asset);
  images.set(asset.id, controller);
  return controller;
}
export async function flushImages(markdown: string, keepalive = false) {
  await Promise.all(assetIds(markdown).map((id) => images.get(id)?.flush(keepalive)));
}
