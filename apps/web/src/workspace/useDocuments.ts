import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type Asset, type DocumentRecord } from '@editor/shared';
import { api, json, message } from '../api';
import { RichEditor } from '../editor/editor';
import {
  cacheImage,
  clearDraft,
  DocumentSave,
  flushImages,
  imageSave,
  loadImages,
  readDraft,
  subscribeImages,
  type SaveStatus,
} from '../persistence';
import { notify } from '../ui/Toast';
import { followHeading, untitled } from './title';

export type LibraryDocument = Omit<DocumentRecord, 'markdown'>;
const ranks: SaveStatus[] = ['Saved', 'Saving', 'Offline', 'Save failed', 'Conflict'];
export const report = (error: unknown) => notify(message(error), { tone: 'error' });

export class DocumentSession {
  readonly editor: RichEditor;
  readonly save: DocumentSave;
  private ids = new Set<string>();
  private previousAssetDoc: object | undefined;
  private listeners = new Set<() => void>();
  private timer?: ReturnType<typeof setTimeout>;
  private sequence = 0;
  private disposed = false;
  private unsubscribeImages: () => void;
  constructor(
    host: HTMLDivElement,
    doc: DocumentRecord,
    recovered: ReturnType<typeof readDraft>,
    onSaved: (save: DocumentSave) => void,
    onLink: () => void,
    onImport: (files: File[]) => void,
  ) {
    let rev = doc.rev;
    this.editor = new RichEditor(host, {
      markdown: recovered?.markdown ?? doc.markdown,
      onLink,
      onImport,
      onError: report,
      onImageChange: () => this.markEdited(),
      onChange: (previous, next) => {
        this.save.title = followHeading(this.save.title, previous, next);
        this.save.changed();
        this.markEdited();
      },
    });
    this.save = new DocumentSave(
      doc,
      () => this.editor.markdown(),
      () => {
        this.emit();
        if (this.save.status === 'Saved' && this.save.rev !== rev) {
          rev = this.save.rev;
          onSaved(this.save);
        }
      },
    );
    this.unsubscribeImages = subscribeImages((id) => {
      if (this.assets().has(id)) this.emit();
    });
    if (recovered) {
      this.save.recover(recovered);
      this.markEdited();
      if (recovered.rev === doc.rev) notify('Recovered unsaved edits from this browser.');
    }
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private emit() {
    this.listeners.forEach((listener) => listener());
  }
  private assets() {
    const doc = this.editor.view.state.doc;
    if (doc !== this.previousAssetDoc) {
      this.ids = this.editor.assetIds();
      this.previousAssetDoc = doc;
    }
    return this.ids;
  }
  get status() {
    let result: { status: SaveStatus; error: string } = this.save;
    for (const id of this.assets()) {
      const image = imageSave(id);
      if (image && ranks.indexOf(image.status) > ranks.indexOf(result.status)) result = image;
    }
    return result;
  }
  flush = async (keepalive = false) => {
    await Promise.all([this.save.flush(keepalive), flushImages(this.assets(), keepalive)]);
  };
  rename(title: string) {
    if (this.save.title === title) return;
    this.save.title = title;
    this.save.changed();
    this.markEdited();
  }
  private markEdited() {
    const sequence = ++this.sequence;
    clearTimeout(this.timer);
    const snapshot = async () => {
      if (this.disposed || sequence !== this.sequence) return;
      try {
        await this.flush();
        if (!this.disposed && sequence === this.sequence)
          await api<unknown>(
            `/api/documents/${this.save.doc.id}/versions`,
            json('POST', { label: 'Automatic snapshot' }),
          );
      } catch {
        if (!this.disposed && sequence === this.sequence)
          this.timer = setTimeout(() => void snapshot(), 60_000);
      }
    };
    this.timer = setTimeout(() => void snapshot(), 60_000);
  }
  namedVersionSaved(sequence: number) {
    if (sequence === this.sequence) clearTimeout(this.timer);
  }
  get editSequence() {
    return this.sequence;
  }
  async copy() {
    const doc = this.editor.view.state.doc;
    const tr = this.editor.view.state.tr;
    const cloned = new Map<string, string>();
    for (const id of this.assets()) {
      let asset = await api<Asset>(`/api/assets/${id}/clone`, json('POST'));
      const edits = imageSave(id)?.asset.edits;
      if (edits)
        asset = await api<Asset>(
          `/api/assets/${asset.id}/edits`,
          json('PUT', { edits_rev: asset.edits_rev, edits }),
        );
      cacheImage(asset);
      cloned.set(id, asset.id);
    }
    doc.descendants((node, pos) => {
      const id = node.type.name === 'image' && cloned.get(node.attrs.assetId);
      if (id) tr.setNodeMarkup(pos, undefined, { ...node.attrs, assetId: id });
    });
    return api<DocumentRecord>(
      '/api/documents',
      json('POST', {
        title: `${this.save.title.slice(0, 188)} (recovered)`,
        markdown: this.editor.markdown(tr.doc),
      }),
    );
  }
  destroy() {
    this.disposed = true;
    clearTimeout(this.timer);
    this.unsubscribeImages();
    this.save.destroy();
    this.editor.destroy();
  }
}

export function useDocuments(
  onOpen: () => void,
  onLink: () => void,
  onImport: (files: File[]) => void,
) {
  const [documents, setDocuments] = useState<LibraryDocument[]>([]);
  const [record, setRecord] = useState<{
    doc: DocumentRecord;
    focus?: boolean;
    recover: boolean;
    title?: string;
  }>();
  const [session, setSession] = useState<DocumentSession>();
  const [loading, setLoading] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const active = useRef<DocumentSession>(undefined);
  const locked = useRef(false);

  async function reloadList() {
    const items = await api<LibraryDocument[]>('/api/documents');
    setDocuments(items);
    return items;
  }
  function apply(doc: DocumentRecord, focus = false, recover = true, title?: string) {
    setRecord({ doc, focus, recover, title });
    localStorage.setItem('studio-active-document', doc.id);
    window.history.replaceState(null, '', `?document=${encodeURIComponent(doc.id)}`);
  }
  async function openInside(id: string, focus = false) {
    const source = active.current;
    await source?.flush();
    const doc = await api<DocumentRecord>(`/api/documents/${id}`);
    const draft = readDraft(doc);
    await loadImages(draft?.markdown ?? doc.markdown);
    await source?.flush();
    apply(doc, focus);
    onOpen();
  }
  async function perform(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    try {
      await action();
    } catch (error) {
      report(error);
    } finally {
      locked.current = false;
      setLoading(false);
    }
  }
  useEffect(() => {
    void perform(async () => {
      const list = await reloadList();
      const id =
        new URLSearchParams(location.search).get('document') ??
        localStorage.getItem('studio-active-document');
      const first = list.find((item) => item.id === id) ?? list[0];
      if (first) await openInside(first.id);
    });
  }, []);
  useLayoutEffect(() => {
    if (!record || !host.current) return;
    const { doc, focus, recover, title } = record;
    const mounted = new DocumentSession(
      host.current,
      doc,
      recover ? readDraft(doc) : undefined,
      (saved) => {
        setDocuments((items) => {
          const item = items.find((entry) => entry.id === doc.id);
          if (!item) return items;
          return [
            { ...item, title: saved.title, rev: saved.rev, updated_at: saved.updatedAt },
            ...items.filter((entry) => entry.id !== doc.id),
          ];
        });
      },
      onLink,
      onImport,
    );
    active.current = mounted;
    setSession(mounted);
    if (title !== undefined) mounted.rename(title);
    if (recover) window.scrollTo({ top: 0, behavior: 'instant' });
    if (focus) mounted.editor.focus();
    return () => {
      mounted.destroy();
      active.current = undefined;
    };
  }, [record]);
  useEffect(() => {
    const flush = (keepalive = false) => {
      void active.current?.flush(keepalive).catch(() => {});
    };
    const exit = () => flush(true);
    const visibility = () => {
      if (document.visibilityState === 'hidden') exit();
    };
    const blur = (event: FocusEvent) => {
      if (
        host.current?.contains(event.target as Node) &&
        !host.current.contains(event.relatedTarget as Node)
      )
        flush();
    };
    window.addEventListener('pagehide', exit);
    window.addEventListener('blur', exit);
    document.addEventListener('visibilitychange', visibility);
    document.addEventListener('focusout', blur);
    return () => {
      window.removeEventListener('pagehide', exit);
      window.removeEventListener('blur', exit);
      document.removeEventListener('visibilitychange', visibility);
      document.removeEventListener('focusout', blur);
    };
  }, []);
  return {
    documents,
    doc: record?.doc,
    session,
    active,
    host,
    loading,
    apply,
    open: (id: string) =>
      perform(async () => {
        if (active.current?.save.doc.id === id) onOpen();
        else await openInside(id);
      }),
    create: () =>
      perform(async () => {
        await active.current?.flush();
        const doc = await api<DocumentRecord>(
          '/api/documents',
          json('POST', { title: untitled, markdown: '# ' }),
        );
        await reloadList();
        await openInside(doc.id, true);
      }),
    duplicate: (id: string) =>
      perform(async () => {
        await active.current?.flush();
        const copy = await api<DocumentRecord>(`/api/documents/${id}/duplicate`, json('POST'));
        await reloadList();
        await openInside(copy.id);
        notify(`Duplicated as "${copy.title}"`);
      }),
    remove: (id: string) =>
      perform(async () => {
        await active.current?.flush();
        await api(`/api/documents/${id}`, json('DELETE'));
        if (active.current?.save.doc.id === id) {
          active.current.destroy();
          setRecord(undefined);
          setSession(undefined);
        }
        const list = await reloadList();
        if (!active.current || active.current.save.doc.id === id) {
          active.current = undefined;
          if (list[0]) await openInside(list[0].id);
        }
        notify('Document deleted');
      }),
    rename: (id: string, value: string) =>
      perform(async () => {
        const title = value.trim() || untitled;
        if (active.current?.save.doc.id === id) {
          active.current.rename(title);
          await active.current.flush().catch(() => {});
        } else {
          const item = await api<DocumentRecord>(`/api/documents/${id}`);
          await api(`/api/documents/${id}`, json('PUT', { rev: item.rev, title }));
          await reloadList();
        }
      }),
    saveCopy: () =>
      perform(async () => {
        const source = active.current;
        if (!source) return;
        const copy = await source.copy();
        await source.flush(true).catch(() => {});
        await reloadList();
        apply(copy);
        onOpen();
        notify(`Saved as "${copy.title}"`);
      }),
    useOther: () =>
      perform(async () => {
        const source = active.current;
        if (!source) return;
        const doc = await api<DocumentRecord>(`/api/documents/${source.save.doc.id}`);
        await loadImages(doc.markdown);
        clearDraft(doc.id);
        apply(doc, false, false);
        await reloadList();
      }),
    importDocument: async (title: string, markdown: string) => {
      if (locked.current) throw new Error('Wait for the current document to finish opening.');
      locked.current = true;
      try {
        await active.current?.flush();
        const doc = await api<DocumentRecord>('/api/documents', json('POST', { title, markdown }));
        await reloadList();
        await loadImages(doc.markdown);
        await active.current?.flush();
        apply(doc);
        onOpen();
      } finally {
        locked.current = false;
      }
    },
  };
}
