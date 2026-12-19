import { useEffect, useRef, useState } from 'react';
import type { DocumentRecord, Edits, VersionRecord } from '@editor/shared';
import { api, json, message } from '../api';
import { RichEditor } from '../editor/editor';
import { parseMarkdown } from '../editor/markdown';
import { Icon } from '../icons';
import { clockTime, historyDay } from '../library/dates';
import { imageSave, loadImages } from '../persistence';
import { IconButton } from '../ui/Button';
import { Dialog } from '../ui/Dialog';
import { notify } from '../ui/Toast';
import { type DocumentSession } from '../workspace/useDocuments';
import { followHeading } from '../workspace/title';
import { compareVersion } from './compare';

type Entry = Pick<VersionRecord, 'id' | 'label' | 'created_at'>;
const dateTime = (value: string) =>
  new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function versionIcon(label: string) {
  if (label === 'Automatic snapshot') return 'clock';
  if (label === 'Before restore') return 'history';
  return label === 'Original document' ? 'document' : 'pencil';
}

export function History({
  session,
  onClose,
  onRestore,
  onPreview,
}: {
  session: DocumentSession;
  onClose: () => void;
  onRestore: (doc: DocumentRecord, title: string) => void;
  onPreview: (visible: boolean) => void;
}) {
  const id = session.save.doc.id;
  const [versions, setVersions] = useState<Entry[]>();
  const [preview, setPreview] = useState<VersionRecord>();
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const selection = useRef(0);
  const alive = useRef(true);
  const latest = useRef<Entry>(undefined);

  async function refresh() {
    setPending(true);
    setError('');
    try {
      const items = await api<Entry[]>(`/api/documents/${id}/versions`);
      latest.current = items[0];
      setVersions(items);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setPending(false);
    }
  }
  function clearPreview() {
    selection.current++;
    setPreview(undefined);
    onPreview(false);
  }
  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
      selection.current++;
      onPreview(false);
    };
  }, [id]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        document.querySelector('dialog[open]')
      )
        return;
      if (preview) clearPreview();
      else onClose();
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  });
  async function select(version: Entry) {
    const request = ++selection.current;
    setError('');
    try {
      const item = await api<VersionRecord>(`/api/documents/${id}/versions/${version.id}`);
      await loadImages(item.markdown);
      if (request === selection.current) {
        setPreview(item);
        onPreview(true);
      }
    } catch (reason) {
      if (request === selection.current) setError(message(reason));
    }
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      await session.flush();
      const previous = (await api<Entry[]>(`/api/documents/${id}/versions`))[0] ?? latest.current;
      const version = await api<VersionRecord>(
        `/api/documents/${id}/versions`,
        json('POST', { label: label.trim() || 'Saved version' }),
      );
      if (previous?.id === version.id) notify(`Nothing has changed since "${version.label}".`);
      if (alive.current) {
        setLabel('');
        await refresh();
      }
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    if (!preview) return;
    setBusy(true);
    setError('');
    try {
      await session.flush();
      const previous = session.editor.view.state.doc;
      const doc = await api<DocumentRecord>(
        `/api/documents/${id}/versions/${preview.id}/restore`,
        json('POST', { rev: session.save.rev }),
      );
      await loadImages(doc.markdown, 'always');
      setConfirm(false);
      clearPreview();
      onRestore(doc, followHeading(session.save.title, previous, parseMarkdown(doc.markdown)));
      notify('Version restored');
      await refresh();
    } catch (reason) {
      setConfirm(false);
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }
  const groups = new Map<string, Entry[]>();
  for (const version of versions ?? []) {
    const date = historyDay(version.created_at);
    const entries = groups.get(date);
    if (entries) entries.push(version);
    else groups.set(date, [version]);
  }
  return (
    <>
      <aside
        className={`history-panel ${preview ? 'history-previewing' : ''}`}
        aria-label="Version history"
      >
        <div className="panel-heading">
          <h2>Version history</h2>
          <IconButton
            label="Close version history"
            icon="close"
            tooltip="end"
            onClick={() => {
              clearPreview();
              onClose();
            }}
          />
        </div>
        <form
          className="version-save"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <input
            className="input"
            aria-label="Version label"
            placeholder="Name this version"
            maxLength={200}
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          <button className="button primary small" disabled={busy}>
            Save version
          </button>
        </form>
        {error && (
          <div className="inline-error" role="alert">
            {error}{' '}
            <button className="text-button" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}
        {pending && <p role="status">Loading versions…</p>}
        <nav
          className="version-list"
          aria-label="Versions"
          onKeyDown={(event) => {
            const delta = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
            if (!delta) return;
            const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
            const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (at >= 0) {
              event.preventDefault();
              buttons[Math.min(buttons.length - 1, Math.max(0, at + delta))]?.focus();
            }
          }}
        >
          <button
            className="version-item"
            aria-current={!preview ? 'true' : undefined}
            onClick={clearPreview}
          >
            <Icon name="document" />
            Current document
          </button>
          {[...groups].map(([day, entries]) => (
            <section key={day}>
              <h3>{day}</h3>
              {entries.map((version) => (
                <button
                  className="version-item"
                  key={version.id}
                  aria-current={preview?.id === version.id ? 'true' : undefined}
                  onClick={() => void select(version)}
                >
                  <Icon name={versionIcon(version.label)} size={16} />
                  <span>
                    {version.label}
                    <small>{clockTime(version.created_at)}</small>
                  </span>
                </button>
              ))}
            </section>
          ))}
          {versions?.length === 0 && <p className="muted">No versions yet.</p>}
        </nav>
      </aside>
      {preview && (
        <Preview
          key={preview.id}
          version={preview}
          session={session}
          onBack={clearPreview}
          onRestore={() => setConfirm(true)}
        />
      )}
      {preview && confirm && (
        <Dialog
          title="Restore this version?"
          onClose={() => {
            if (!busy) setConfirm(false);
          }}
        >
          <p>
            Text, images, annotations, and crops go back to {dateTime(preview.created_at)}. Your
            current document is saved first as “Before restore”, so you can return to it.
          </p>
          <div className="dialog-actions">
            <button
              className="button"
              data-autofocus
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
              Cancel
            </button>
            <button className="button primary" disabled={busy} onClick={() => void restore()}>
              Restore version
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Preview({
  version,
  session,
  onBack,
  onRestore,
}: {
  version: VersionRecord;
  session: DocumentSession;
  onBack: () => void;
  onRestore: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [details] = useState(() => {
    const edits = JSON.parse(version.asset_edits_json) as Record<string, Edits>;
    return {
      edits,
      ...compareVersion(
        parseMarkdown(version.markdown),
        session.editor.view.state.doc,
        edits,
        (id) => imageSave(id)?.asset.edits,
      ),
    };
  });
  useEffect(() => {
    const editor = new RichEditor(host.current!, {
      markdown: version.markdown,
      readOnly: true,
      versionEdits: details.edits,
      changedBlocks: details.blocks,
      changedImages: details.images,
      onChange: () => {},
      onError: () => {},
    });
    const frame = requestAnimationFrame(() =>
      host.current
        ?.querySelector('.version-changed, .version-image-changed')
        ?.scrollIntoView({ block: 'center' }),
    );
    return () => {
      cancelAnimationFrame(frame);
      editor.destroy();
    };
  }, [version, details]);
  return (
    <section
      className="preview-layer"
      id="version-preview"
      tabIndex={-1}
      aria-label="Version preview"
    >
      <header className="preview-bar">
        <div>
          <strong>
            Viewing {version.label} · {clockTime(version.created_at)}
          </strong>
          <p className="muted">{details.summary}</p>
        </div>
        <div>
          <button className="button small" onClick={onBack}>
            Back to editing
          </button>
          <button className="button primary small" onClick={onRestore}>
            Restore this version
          </button>
        </div>
      </header>
      <div className="document-paper version-preview" ref={host} />
    </section>
  );
}
