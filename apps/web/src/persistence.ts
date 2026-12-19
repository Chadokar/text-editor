import {
  type Asset,
  type DocumentRecord,
  type Edits,
  assetIds,
  validateEdits,
} from '@editor/shared';
import { api, ApiError, json, message } from './api';

export type SaveStatus = 'Saved' | 'Saving' | 'Offline' | 'Save failed' | 'Conflict';
type Draft = { markdown: string; title: string; rev: number };
const draftKey = (id: string) => `studio-document-${id}`;
function store(key: string, value: object | null) {
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value));
    else localStorage.removeItem(key);
  } catch {
    /* Browser storage can be unavailable or full. */
  }
}
export const clearDraft = (id: string) => store(draftKey(id), null);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameText = (a: Omit<Draft, 'rev'>, b: Omit<Draft, 'rev'>) =>
  a.markdown === b.markdown && a.title === b.title;

/**
 * Saves a draft. A rejected revision is not a conflict when the server already holds this exact
 * content, which happens if an earlier response was lost to a reload or a dropped connection.
 */
async function put<T>(
  url: string,
  saved: string,
  draft: object,
  keepalive: boolean,
  isSame: (current: T) => boolean,
) {
  try {
    return await api<T>(url, { ...json('PUT', draft), keepalive });
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    const current = await api<T>(saved);
    if (isSame(current)) return current;
    throw error;
  }
}
export function readDraft(doc: DocumentRecord): Draft | undefined {
  try {
    const draft = JSON.parse(localStorage.getItem(draftKey(doc.id)) ?? 'null');
    if (
      typeof draft?.markdown === 'string' &&
      typeof draft.title === 'string' &&
      Number.isSafeInteger(draft.rev)
    ) {
      if (!sameText(draft, doc)) return draft;
      clearDraft(doc.id);
    }
  } catch {
    /* Invalid recovery entries are ignored. */
  }
}

abstract class Saver<Payload extends object> {
  status: SaveStatus = 'Saved';
  error = '';
  private generation = 0;
  private saved = 0;
  private debounce?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  private delay = 2000;
  private destroyed = false;
  protected abstract get key(): string;
  protected abstract payload(): Payload;
  protected abstract persist(payload: Payload, keepalive: boolean): Promise<void>;
  protected abstract notify(): void;

  protected dirty(conflict?: string) {
    this.generation++;
    if (conflict) {
      this.status = 'Conflict';
      this.error = conflict;
    } else if (!this.retry && this.status !== 'Conflict') this.status = 'Saving';
    this.notify();
    clearTimeout(this.debounce);
    this.debounce = setTimeout(() => {
      if (this.retry || this.status === 'Conflict') store(this.key, this.payload());
      else this.backgroundFlush();
    }, 600);
  }

  private backgroundFlush = () => {
    void this.flush().catch(() => {});
  };

  private cancelRetry() {
    clearTimeout(this.retry);
    this.retry = undefined;
    if (typeof window !== 'undefined') window.removeEventListener('online', this.backgroundFlush);
  }

  async flush(keepalive = false): Promise<void> {
    clearTimeout(this.debounce);
    if (this.destroyed || this.generation === this.saved) return;
    if (keepalive) store(this.key, this.payload());
    if (this.pending) {
      await this.pending;
      return this.flush(keepalive);
    }
    const payload = this.payload();
    store(this.key, payload);
    if (this.status === 'Conflict') throw new Error(this.error);
    this.cancelRetry();
    const generation = this.generation;
    if (this.status !== 'Offline') this.status = 'Saving';
    this.notify();
    this.pending = this.persist(payload, keepalive)
      .then(() => {
        this.saved = generation;
        this.delay = 2000;
        if (this.destroyed) return;
        this.status = generation === this.generation ? 'Saved' : 'Saving';
        this.error = '';
        store(this.key, this.status === 'Saved' ? null : this.payload());
        this.notify();
      })
      .catch((error: unknown) => {
        if (this.destroyed) throw error;
        const status = error instanceof ApiError ? error.status : undefined;
        this.status = status === 409 ? 'Conflict' : status === 0 ? 'Offline' : 'Save failed';
        this.error = message(error);
        if (status === 0 || (status !== undefined && status >= 500)) {
          this.retry = setTimeout(this.backgroundFlush, this.delay);
          this.delay = Math.min(30_000, this.delay * 2);
          if (typeof window !== 'undefined')
            window.addEventListener('online', this.backgroundFlush);
        }
        this.notify();
        throw error;
      })
      .finally(() => {
        this.pending = undefined;
      });
    await this.pending;
    if (generation !== this.generation) return this.flush(keepalive);
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.debounce);
    this.cancelRetry();
  }
}

export class DocumentSave extends Saver<Draft> {
  title: string;
  rev: number;
  updatedAt: string;
  private recoveryRev?: number;
  constructor(
    readonly doc: DocumentRecord,
    readonly markdown: () => string,
    readonly notify: () => void,
  ) {
    super();
    this.title = doc.title;
    this.rev = doc.rev;
    this.updatedAt = doc.updated_at;
  }
  protected get key() {
    return draftKey(this.doc.id);
  }
  protected payload() {
    return { markdown: this.markdown(), title: this.title, rev: this.recoveryRev ?? this.rev };
  }
  protected async persist(draft: Draft, keepalive: boolean) {
    const url = `/api/documents/${this.doc.id}`;
    const saved = await put<DocumentRecord>(url, url, draft, keepalive, (current) =>
      sameText(current, draft),
    );
    this.rev = saved.rev;
    this.updatedAt = saved.updated_at;
  }
  changed() {
    this.dirty();
  }
  recover(draft: Draft) {
    this.title = draft.title;
    if (draft.rev !== this.rev) this.recoveryRev = draft.rev;
    this.dirty(
      draft.rev === this.rev ? undefined : 'A recovered draft differs from the server version.',
    );
  }
}

type ImageDraft = { edits: Edits; edits_rev: number };
const imageListeners = new Set<(id: string) => void>();
export function subscribeImages(listener: (id: string) => void) {
  imageListeners.add(listener);
  return () => {
    imageListeners.delete(listener);
  };
}
export class ImageSave extends Saver<ImageDraft> {
  private listeners = new Set<() => void>();
  private recoveryRev?: number;
  constructor(public asset: Asset) {
    super();
    try {
      const draft = JSON.parse(localStorage.getItem(this.key) ?? 'null');
      if (validateEdits(draft?.edits) && same(draft.edits, asset.edits)) store(this.key, null);
      else if (validateEdits(draft?.edits)) {
        if (Number.isSafeInteger(draft.edits_rev) && draft.edits_rev !== asset.edits_rev)
          this.recoveryRev = draft.edits_rev;
        this.asset = { ...asset, edits: draft.edits };
        this.dirty(
          draft.edits_rev === asset.edits_rev
            ? undefined
            : 'Recovered image edits differ from the server. Save an independent copy.',
        );
      }
    } catch {
      /* Invalid recovery entries are ignored. */
    }
  }
  protected get key() {
    return `studio-image-${this.asset.id}`;
  }
  protected payload() {
    return { edits: this.asset.edits, edits_rev: this.recoveryRev ?? this.asset.edits_rev };
  }
  protected async persist(draft: ImageDraft, keepalive: boolean) {
    const url = `/api/assets/${this.asset.id}`;
    const saved = await put<Asset>(`${url}/edits`, url, draft, keepalive, (current) =>
      same(current.edits, draft.edits),
    );
    this.asset = { ...this.asset, edits_rev: saved.edits_rev };
  }
  protected notify() {
    this.listeners.forEach((listener) => listener());
    imageListeners.forEach((listener) => listener(this.asset.id));
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  change(edits: Edits) {
    this.asset = { ...this.asset, edits };
    if (this.status !== 'Offline') store(this.key, this.payload());
    this.dirty();
  }
}
const images = new Map<string, ImageSave>();
export const imageSave = (id: string) => images.get(id);
/** `newer` replaces cached images the server has newer edits for, unless local edits are unsaved. */
export async function loadImages(
  markdown: string,
  refresh: 'never' | 'newer' | 'always' = 'never',
) {
  await Promise.all(
    assetIds(markdown).map(async (id) => {
      if (refresh === 'never' && images.has(id)) return;
      try {
        const asset = await api<Asset>(`/api/assets/${id}`);
        const cached = images.get(id);
        if (
          !cached ||
          refresh === 'always' ||
          (refresh === 'newer' &&
            cached.status === 'Saved' &&
            asset.edits_rev > cached.asset.edits_rev)
        )
          cacheImage(asset);
      } catch {
        /* Missing assets are rendered as placeholders. */
      }
    }),
  );
}
export function cacheImage(asset: Asset) {
  images.get(asset.id)?.destroy();
  const controller = new ImageSave(asset);
  images.set(asset.id, controller);
  imageListeners.forEach((listener) => listener(asset.id));
  return controller;
}
export async function flushImages(ids: Iterable<string>, keepalive = false) {
  await Promise.all([...ids].map((id) => images.get(id)?.flush(keepalive)));
}
