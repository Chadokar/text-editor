import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentSave, ImageSave, readDraft } from './persistence';
import { emptyEdits, type DocumentRecord } from '@editor/shared';

const doc: DocumentRecord = {
  id: 'a',
  title: 'A document',
  markdown: '',
  rev: 0,
  created_at: '',
  updated_at: '',
};
describe('serialized autosave and recovery', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('serializes requests and retains typing that arrives during a save', async () => {
    let markdown = 'First';
    let resolveFirst!: (response: Response) => void;
    const fetch = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(Response.json({ ...doc, rev: 2 }));
    vi.stubGlobal('fetch', fetch);
    const save = new DocumentSave(
      doc,
      () => markdown,
      () => {},
    );
    save.changed();
    const first = save.flush();
    markdown = 'First plus later typing';
    save.changed();
    const second = save.flush(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readDraft(doc)?.markdown).toBe(markdown);
    resolveFirst(Response.json({ ...doc, rev: 1 }));
    await Promise.all([first, second]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ title: doc.title, markdown, rev: 1 });
    expect(save.rev).toBe(2);
    expect(readDraft(doc)).toBeUndefined();
    save.destroy();
  });
  it('keeps a local recovery copy on network failure and does not overwrite a conflict', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(
        Response.json({ error: 'Another tab changed this document.' }, { status: 409 }),
      )
      .mockResolvedValueOnce(Response.json({ ...doc, markdown: 'Their text', rev: 1 }));
    vi.stubGlobal('fetch', fetch);
    const save = new DocumentSave(
      doc,
      () => 'My unsaved text',
      () => {},
    );
    save.changed();
    await expect(save.flush()).rejects.toThrow('Offline');
    expect(save.status).toBe('Save failed');
    expect(readDraft(doc)?.markdown).toBe('My unsaved text');
    await expect(save.flush()).rejects.toThrow('Another tab');
    expect(save.status).toBe('Conflict');
    await expect(save.flush()).rejects.toThrow('Another tab');
    // The rejected save is followed only by a read of the other version, never another write.
    expect(fetch.mock.calls.map(([, options]) => options.method ?? 'GET')).toEqual([
      'PUT',
      'PUT',
      'GET',
    ]);
    save.destroy();
  });
  it('recovers valid image edits and rejects malformed recovery data', () => {
    const asset = {
      id: 'image',
      width: 100,
      height: 100,
      mime: 'image/png',
      edits: emptyEdits(),
      edits_rev: 2,
    };
    localStorage.setItem(
      'studio-image-image',
      JSON.stringify({
        edits: { version: 1, crop: { x: 0, y: 0, w: 0.5, h: 0.5 }, annotations: [] },
        edits_rev: 1,
      }),
    );
    const recovered = new ImageSave(asset);
    expect(recovered.status).toBe('Conflict');
    expect(recovered.asset.edits.crop?.w).toBe(0.5);
    localStorage.setItem(
      'studio-image-image',
      JSON.stringify({ edits: { annotations: '<invalid>' }, edits_rev: 2 }),
    );
    expect(new ImageSave(asset).asset.edits).toEqual(emptyEdits());
  });
  it('stays offline while editing, retains the latest draft, and retries with backoff', async () => {
    let markdown = 'Before going offline';
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ ...doc, rev: 1 }));
    vi.stubGlobal('fetch', fetch);
    const save = new DocumentSave(
      doc,
      () => markdown,
      () => {},
    );
    save.changed();
    await vi.advanceTimersByTimeAsync(600);
    expect(save.status).toBe('Offline');
    markdown = 'More offline edits';
    save.changed();
    await vi.advanceTimersByTimeAsync(600);
    expect(save.status).toBe('Offline');
    expect(readDraft(doc)?.markdown).toBe(markdown);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1400);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(save.status).toBe('Saved');
    expect(readDraft(doc)).toBeUndefined();
    save.destroy();
  });
  it('keeps the recovery draft without retrying a rejected 400 request', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ error: 'Invalid data' }, { status: 400 }));
    vi.stubGlobal('fetch', fetch);
    const save = new DocumentSave(
      doc,
      () => 'Local draft',
      () => {},
    );
    save.changed();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save.status).toBe('Save failed');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(readDraft(doc)?.markdown).toBe('Local draft');
    save.destroy();
  });
  it('retries a failed image save immediately when the browser comes online', async () => {
    const asset = {
      id: 'image',
      width: 100,
      height: 100,
      mime: 'image/png',
      edits: emptyEdits(),
      edits_rev: 0,
    };
    const edits = { ...emptyEdits(), crop: { x: 0, y: 0, w: 0.5, h: 0.5 } };
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(Response.json({ ...asset, edits, edits_rev: 1 }));
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('fetch', fetch);
    const save = new ImageSave(asset);
    save.change(edits);
    await vi.advanceTimersByTimeAsync(600);
    expect(save.status).toBe('Offline');
    expect(localStorage.getItem('studio-image-image')).toContain('"edits_rev":0');
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(save.status).toBe('Saved');
    expect(save.asset.edits).toEqual(edits);
    expect(localStorage.getItem('studio-image-image')).toBeNull();
    save.destroy();
  });
  it('does not report a conflict when its own lost save already reached the server', async () => {
    const stored = { ...doc, markdown: 'My text', rev: 1 };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ error: 'Changed.' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json(stored));
    vi.stubGlobal('fetch', fetch);
    const save = new DocumentSave(
      doc,
      () => 'My text',
      () => {},
    );
    save.changed();
    await save.flush();
    expect(save.status).toBe('Saved');
    expect(save.rev).toBe(1);
    save.destroy();

    const key = 'studio-document-a';
    localStorage.setItem(key, JSON.stringify({ markdown: 'My text', title: doc.title, rev: 0 }));
    expect(readDraft(stored)).toBeUndefined();
    expect(localStorage.getItem(key)).toBeNull();
  });
});
