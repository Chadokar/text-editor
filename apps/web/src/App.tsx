import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  assetIds,
  type Asset,
  type DocumentRecord,
  type ExportRecord,
  type VersionRecord,
} from '@editor/shared';
import { api, json, message } from './api';
import { Icon } from './icons';
import {
  DocumentSave,
  readDraft,
  loadImages,
  flushImages,
  imageSave,
  cacheImage,
  type SaveStatus,
} from './persistence';
import { RichEditor } from './editor/editor';

type LibraryDocument = Omit<DocumentRecord, 'markdown'>;
type Dialog = { title: string; body: ReactNode } | null;
const relativeDate = (value: string) => {
  const days = Math.floor((Date.now() - Date.parse(value)) / 86400000);
  return days === 0
    ? 'Today'
    : days === 1
      ? 'Yesterday'
      : new Date(value).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

function ReadOnlyVersion({ version }: { version: VersionRecord }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let editor: RichEditor | undefined,
      alive = true;
    void loadImages(version.markdown).then(() => {
      if (alive && element.current)
        editor = new RichEditor(element.current, {
          markdown: version.markdown,
          readOnly: true,
          versionEdits: JSON.parse(version.asset_edits_json),
          onChange: () => {},
          onError: () => {},
        });
    });
    return () => {
      alive = false;
      editor?.destroy();
    };
  }, [version]);
  return <div className="version-preview" ref={element} />;
}

export function App() {
  const [documents, setDocuments] = useState<LibraryDocument[]>([]),
    [doc, setDoc] = useState<DocumentRecord>();
  const [title, setTitle] = useState(''),
    [query, setQuery] = useState(''),
    [loading, setLoading] = useState(true);
  const [error, setError] = useState(''),
    [status, setStatus] = useState<SaveStatus>('Saved');
  const [selection, setSelection] = useState(0),
    [wordCount, setWordCount] = useState(0),
    [headings, setHeadings] = useState<{ text: string; level: number; pos: number }[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null),
    [versionsOpen, setVersionsOpen] = useState(false),
    [versions, setVersions] = useState<VersionRecord[]>([]),
    [previewVersion, setPreviewVersion] = useState<VersionRecord>();
  const [exports, setExports] = useState<ExportRecord[]>([]),
    [exportBusy, setExportBusy] = useState(false),
    [exportOpen, setExportOpen] = useState(false);
  const [pollTick, setPollTick] = useState(0),
    pollAttempt = useRef(0);
  const [sidebarOpen, setSidebarOpen] = useState(false),
    [menu, setMenu] = useState<string>(),
    [linkOpen, setLinkOpen] = useState(false),
    [linkUrl, setLinkUrl] = useState(''),
    [linkText, setLinkText] = useState('');
  const [versionLabel, setVersionLabel] = useState(''),
    [versionBusy, setVersionBusy] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<RichEditor>(undefined),
    save = useRef<DocumentSave>(undefined),
    imageInput = useRef<HTMLInputElement>(null),
    importInput = useRef<HTMLInputElement>(null),
    importFolderInput = useRef<HTMLInputElement>(null);
  const recovered = useRef<ReturnType<typeof readDraft>>(undefined),
    versionDirty = useRef(false),
    initialLoad = useRef(false),
    statsTimer = useRef<ReturnType<typeof setTimeout>>(undefined),
    imageTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const switchPending = useRef(false),
    generation = useRef(0);
  const lastEdit = useRef(0),
    editSequence = useRef(0);
  const markEdited = () => {
    versionDirty.current = true;
    lastEdit.current = Date.now();
    editSequence.current++;
  };
  const reloadList = async () => {
    const list = await api<LibraryDocument[]>('/api/documents');
    setDocuments(list);
    return list;
  };
  const flush = async (keepalive = false) => {
    await Promise.all([
      save.current?.flush(keepalive),
      editor.current && flushImages(editor.current.markdown(), keepalive),
    ]);
  };
  const updateStats = () => {
    clearTimeout(statsTimer.current);
    statsTimer.current = setTimeout(() => {
      const rich = editor.current;
      if (!rich) return;
      const text = rich.view.state.doc.textBetween(0, rich.view.state.doc.content.size, ' ').trim();
      setWordCount(text ? text.split(/\s+/).length : 0);
      const items: typeof headings = [];
      rich.view.state.doc.descendants((node, pos) => {
        if (node.type.name === 'heading')
          items.push({ text: node.textContent, level: node.attrs.level, pos });
      });
      setHeadings(items);
    }, 650);
  };
  const openLink = () => {
    const rich = editor.current;
    if (!rich) return;
    const { text, href } = rich.linkInfo();
    setLinkText(text);
    setLinkUrl(href);
    setLinkOpen(true);
  };
  const openDocument = async (id: string) => {
    if (switchPending.current) return;
    switchPending.current = true;
    try {
      await flush();
      setLoading(true);
      setError('');
      const server = await api<DocumentRecord>(`/api/documents/${id}`);
      recovered.current = readDraft(server);
      const document = recovered.current
        ? { ...server, markdown: recovered.current.markdown, title: recovered.current.title }
        : server;
      const [, jobs] = await Promise.all([
        loadImages(document.markdown),
        api<ExportRecord[]>(`/api/documents/${id}/exports`).catch(() => []),
      ]);
      await flush();
      setExports((previous) =>
        [
          ...jobs,
          ...previous.filter((job) => !jobs.some((current) => current.id === job.id)),
        ].slice(0, 20),
      );
      setTitle(document.title);
      setDoc(document);
      setMenu(undefined);
      setSidebarOpen(false);
      setVersionsOpen(false);
      setPreviewVersion(undefined);
      versionDirty.current = false;
      localStorage.setItem('studio-active-document', id);
      window.history.replaceState(null, '', `?document=${encodeURIComponent(id)}`);
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
      switchPending.current = false;
    }
  };
  useEffect(() => {
    if (initialLoad.current) return;
    initialLoad.current = true;
    void reloadList()
      .then((list) => {
        const active =
          new URLSearchParams(window.location.search).get('document') ??
          localStorage.getItem('studio-active-document');
        const first = list.find((item) => item.id === active) ?? list[0];
        if (first) return openDocument(first.id);
        setLoading(false);
      })
      .catch((e) => {
        setError(message(e));
        setLoading(false);
      });
  }, []);
  useLayoutEffect(() => {
    if (!doc || !host.current) return;
    const token = ++generation.current;
    const rich = new RichEditor(host.current, {
      markdown: doc.markdown,
      onChange: () => {
        save.current?.changed();
        markEdited();
        updateStats();
      },
      onSelection: () => setSelection((n) => n + 1),
      onImageChange: () => {
        markEdited();
        setStatus('Saving');
        clearTimeout(imageTimer.current);
        imageTimer.current = setTimeout(() => {
          void flushImages(rich.markdown())
            .then(() => setStatus(save.current?.status ?? 'Saved'))
            .catch((e) => {
              setStatus('Save failed');
              setError(message(e));
            });
        }, 700);
      },
      onError: setError,
      onLink: openLink,
    });
    editor.current = rich;
    const controller = new DocumentSave(
      doc,
      () => rich.markdown(),
      () => {
        if (token !== generation.current) return;
        setStatus(controller.status);
        if (controller.status === 'Saved')
          setDocuments((list) =>
            list.map((item) =>
              item.id === doc.id
                ? {
                    ...item,
                    title: controller.title,
                    rev: controller.rev,
                    updated_at: new Date().toISOString(),
                  }
                : item,
            ),
          );
        if (controller.error) setError(controller.error);
      },
    );
    save.current = controller;
    if (recovered.current) {
      controller.recover(recovered.current);
      recovered.current = undefined;
    } else setStatus('Saved');
    updateStats();
    return () => {
      clearTimeout(statsTimer.current);
      clearTimeout(imageTimer.current);
      controller.destroy();
      rich.destroy();
      editor.current = undefined;
      save.current = undefined;
    };
  }, [doc]);
  useEffect(() => {
    const onExit = () => {
      void flush(true).catch(() => {});
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') onExit();
    };
    const onBlur = (event: FocusEvent) => {
      if (
        host.current?.contains(event.target as Node) &&
        !host.current.contains(event.relatedTarget as Node)
      )
        void flush().catch(() => {});
    };
    window.addEventListener('pagehide', onExit);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('focusout', onBlur);
    return () => {
      window.removeEventListener('pagehide', onExit);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('focusout', onBlur);
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!doc || !versionDirty.current || Date.now() - lastEdit.current < 60_000) return;
      const sequence = editSequence.current;
      void flush()
        .then(() =>
          api(`/api/documents/${doc.id}/versions`, json('POST', { label: 'Automatic snapshot' })),
        )
        .then(() => {
          if (editSequence.current === sequence) versionDirty.current = false;
        })
        .catch(() => {});
    }, 10_000);
    return () => clearInterval(timer);
  }, [doc]);
  useEffect(() => {
    const pending = exports.filter((job) => ['queued', 'running'].includes(job.status));
    if (!pending.length) return;
    const timer = setTimeout(
      () => {
        void Promise.all(pending.map((job) => api<ExportRecord>(`/api/exports/${job.id}`)))
          .then((updates) =>
            setExports((list) =>
              list.map((job) => updates.find((update) => update.id === job.id) ?? job),
            ),
          )
          .catch((e) => setError(message(e)))
          .finally(() => {
            pollAttempt.current++;
            setPollTick((value) => value + 1);
          });
      },
      Math.min(5000, 800 * 1.5 ** Math.min(5, pollAttempt.current)),
    );
    return () => clearTimeout(timer);
  }, [exports, pollTick]);
  useEffect(() => {
    if (!dialog && !linkOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDialog(null);
        setLinkOpen(false);
        editor.current?.focus();
      }
      if (event.key === 'Tab') {
        const focusable = [
          ...document.querySelectorAll<HTMLElement>(
            '[role="dialog"] button, [role="dialog"] input, [role="dialog"] select, [role="dialog"] textarea',
          ),
        ].filter((element) => !element.hasAttribute('disabled'));
        const first = focusable[0],
          last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [dialog, linkOpen]);
  const create = async () => {
    try {
      await flush();
      const created = await api<DocumentRecord>(
        '/api/documents',
        json('POST', { title: 'Untitled document' }),
      );
      await reloadList();
      await openDocument(created.id);
    } catch (e) {
      setError(message(e));
    }
  };
  const duplicate = async (id: string) => {
    try {
      await flush();
      const copy = await api<DocumentRecord>(`/api/documents/${id}/duplicate`, json('POST'));
      await reloadList();
      await openDocument(copy.id);
    } catch (e) {
      setError(message(e));
    }
  };
  const deleteDocument = (item: LibraryDocument) => {
    setDialog({
      title: 'Delete document?',
      body: (
        <>
          <p>“{item.title}” and its version history will be removed. This cannot be undone.</p>
          <div className="dialog-actions">
            <button className="button" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button
              className="button destructive"
              onClick={() =>
                void (async () => {
                  try {
                    await flush();
                    await api(`/api/documents/${item.id}`, json('DELETE'));
                    setDialog(null);
                    setMenu(undefined);
                    const list = await reloadList();
                    if (item.id === doc?.id) {
                      setDoc(undefined);
                      if (list[0]) await openDocument(list[0].id);
                    }
                  } catch (e) {
                    setError(message(e));
                  }
                })()
              }
            >
              Delete document
            </button>
          </div>
        </>
      ),
    });
  };
  const rename = (item: LibraryDocument) => {
    setDialog({
      title: 'Rename document',
      body: (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void (async () => {
              try {
                const name = String(form.get('title')).trim();
                if (item.id === doc?.id && save.current) {
                  setTitle(name);
                  save.current.title = name;
                  save.current.changed();
                  await flush();
                } else {
                  const current = await api<DocumentRecord>(`/api/documents/${item.id}`);
                  await api(
                    `/api/documents/${item.id}`,
                    json('PUT', { rev: current.rev, title: name }),
                  );
                }
                await reloadList();
                setDialog(null);
              } catch (e) {
                setError(message(e));
              }
            })();
          }}
        >
          <label className="field">
            Document name
            <input name="title" defaultValue={item.title} autoFocus maxLength={200} required />
          </label>
          <div className="dialog-actions">
            <button type="button" className="button" onClick={() => setDialog(null)}>
              Cancel
            </button>
            <button className="button primary">Save name</button>
          </div>
        </form>
      ),
    });
  };
  const saveCopy = async () => {
    if (!editor.current || !save.current) return;
    try {
      let markdown = editor.current.markdown();
      for (const id of assetIds(markdown)) {
        const cloned = await api<Asset>(`/api/assets/${id}/clone`, json('POST'));
        const local = imageSave(id)?.asset.edits;
        const asset = local
          ? await api<Asset>(
              `/api/assets/${cloned.id}/edits`,
              json('PUT', { edits_rev: cloned.edits_rev, edits: local }),
            )
          : cloned;
        cacheImage(asset);
        markdown = markdown.replaceAll(`/assets/${id}`, `/assets/${asset.id}`);
      }
      const copy = await api<DocumentRecord>(
        '/api/documents',
        json('POST', { title: `${save.current.title} (recovered)`, markdown }),
      );
      save.current.destroy();
      save.current = undefined;
      editor.current.destroy();
      editor.current = undefined;
      await reloadList();
      await openDocument(copy.id);
    } catch (e) {
      setError(message(e));
    }
  };
  const exportPdf = async () => {
    if (!doc || exportBusy) return;
    setExportBusy(true);
    setError('');
    try {
      await flush();
      const job = await api<ExportRecord>(`/api/documents/${doc.id}/exports`, json('POST'));
      pollAttempt.current = 0;
      setExports((list) => [job, ...list].slice(0, 20));
      setExportOpen(true);
    } catch (e) {
      setError(message(e));
    } finally {
      setExportBusy(false);
    }
  };
  const retryExport = async (id: string) => {
    try {
      const job = await api<ExportRecord>(`/api/exports/${id}/retry`, json('POST'));
      pollAttempt.current = 0;
      setExports((list) => [job, ...list].slice(0, 20));
    } catch (e) {
      setError(message(e));
    }
  };
  const showVersions = async () => {
    if (!doc) return;
    setVersionsOpen(true);
    setPreviewVersion(undefined);
    try {
      setVersions(await api<VersionRecord[]>(`/api/documents/${doc.id}/versions`));
    } catch (e) {
      setError(message(e));
    }
  };
  const saveVersion = async () => {
    if (!doc) return;
    setVersionBusy(true);
    try {
      await flush();
      await api(
        `/api/documents/${doc.id}/versions`,
        json('POST', { label: versionLabel.trim() || 'Saved version' }),
      );
      versionDirty.current = false;
      setVersionLabel('');
      await showVersions();
    } catch (e) {
      setError(message(e));
    } finally {
      setVersionBusy(false);
    }
  };
  const restoreVersion = async () => {
    if (!doc || !previewVersion || !save.current) return;
    setVersionBusy(true);
    try {
      await flush();
      const restored = await api<DocumentRecord>(
        `/api/documents/${doc.id}/versions/${previewVersion.id}/restore`,
        json('POST', { rev: save.current.rev }),
      );
      await loadImages(restored.markdown, true);
      setDoc(restored);
      setTitle(restored.title);
      setPreviewVersion(undefined);
      versionDirty.current = false;
      await showVersions();
    } catch (e) {
      setError(message(e));
    } finally {
      setVersionBusy(false);
    }
  };
  const importMarkdown = async (files: File[]) => {
    const markdownFile = files.find((file) => /\.md$/i.test(file.name));
    if (!markdownFile) {
      setError('Select a .md file and its images together.');
      return;
    }
    try {
      await flush();
      setLoading(true);
      let markdown = await markdownFile.text();
      const paths = [
        ...new Set([...markdown.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1])),
      ];
      const missing: string[] = [];
      for (const path of paths) {
        if (/^\/assets\//.test(path)) continue;
        const name = decodeURIComponent(path.split('/').pop() ?? '');
        const file = files.find((file) => file.name === name);
        if (!file) {
          missing.push(name);
          continue;
        }
        const asset = await api<Asset>('/api/assets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: file,
        });
        cacheImage(asset);
        markdown = markdown.replaceAll(`(${path})`, `(/assets/${asset.id})`);
      }
      const created = await api<DocumentRecord>(
        '/api/documents',
        json('POST', {
          title:
            markdown.match(/^#\s+(.+)/)?.[1]?.slice(0, 200) ??
            markdownFile.name.replace(/\.md$/i, ''),
          markdown,
        }),
      );
      await reloadList();
      await openDocument(created.id);
      if (missing.length)
        setError(
          `Imported the document. Select these images with the markdown file to include them: ${missing.join(', ')}.`,
        );
    } catch (e) {
      setError(message(e));
    } finally {
      setLoading(false);
    }
  };
  const currentEditor = editor.current;
  const filtered = documents.filter((item) =>
    item.title.toLowerCase().includes(query.toLowerCase()),
  );
  const pendingExports = exports.filter((job) => ['running', 'queued'].includes(job.status)).length;
  void selection;
  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Document library">
        <a className="brand" href="/" aria-label="Document Studio home">
          <span className="brand-symbol">
            <i />
            <i />
            <i />
          </span>
          <span>
            trupeer<span className="brand-dot">.</span>
          </span>
          <span className="studio-badge">STUDIO</span>
        </a>
        <div className="workspace">
          <span className="workspace-avatar">S</span>
          <div>
            <strong>My workspace</strong>
            <small>Personal space</small>
          </div>
          <Icon name="down" size={15} />
        </div>
        <button className="button primary new-document" onClick={() => void create()}>
          <Icon name="plus" />
          New document
        </button>
        <label className="search-field">
          <Icon name="search" size={16} />
          <input
            aria-label="Search documents"
            placeholder="Search documents…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <kbd>⌕</kbd>
        </label>
        <div className="library-heading">
          <span>YOUR DOCUMENTS</span>
          <span>{documents.length}</span>
        </div>
        <nav className="document-list" aria-label="Documents">
          {filtered.map((item) => (
            <div className={`document-item ${doc?.id === item.id ? 'selected' : ''}`} key={item.id}>
              <button
                className="document-link"
                onClick={() => void openDocument(item.id)}
                title={item.title}
              >
                <Icon name="document" size={18} />
                <span>
                  {item.title}
                  <small>{relativeDate(item.updated_at)}</small>
                </span>
              </button>
              <button
                className="icon-button document-more"
                aria-label={`Actions for ${item.title}`}
                onClick={() => setMenu(menu === item.id ? undefined : item.id)}
              >
                <Icon name="more" size={17} />
              </button>
              {menu === item.id && (
                <>
                  <button
                    className="menu-dismiss"
                    aria-label="Close document actions"
                    onClick={() => setMenu(undefined)}
                  />
                  <div className="dropdown-menu">
                    <button
                      onClick={() => {
                        setMenu(undefined);
                        rename(item);
                      }}
                    >
                      <Icon name="text" size={16} />
                      Rename
                    </button>
                    <button onClick={() => void duplicate(item.id)}>
                      <Icon name="copy" size={16} />
                      Duplicate
                    </button>
                    <button className="danger" onClick={() => deleteDocument(item)}>
                      <Icon name="trash" size={16} />
                      Delete
                    </button>
                  </div>
                </>
              )}
            </div>
          ))}
          {!filtered.length && (
            <p className="sidebar-empty">
              {query ? 'No documents match your search.' : 'Your documents will appear here.'}
            </p>
          )}
        </nav>
        <div className="import-actions">
          <button className="import-button" onClick={() => importInput.current?.click()}>
            <Icon name="upload" size={17} />
            Import markdown<span>.md</span>
          </button>
          <button
            className="icon-button"
            aria-label="Import folder with images"
            title="Import folder with images"
            onClick={() => importFolderInput.current?.click()}
          >
            <Icon name="folder" size={17} />
          </button>
        </div>
        <div className="sidebar-tip">
          <span className="tip-icon">
            <Icon name="spark" size={17} />
          </span>
          <strong>A little more than words.</strong>
          <p>Click any image to annotate, blur, or crop it. Right where you write.</p>
          <span>Make it clear. Make it yours.</span>
        </div>
        <div className="sidebar-user">
          <span className="user-avatar">SC</span>
          <div>
            <strong>My local workspace</strong>
            <small>
              <i />
              Stored on this device
            </small>
          </div>
        </div>
      </aside>
      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumbs">
            <button
              className="icon-button mobile-menu"
              aria-label="Toggle library"
              onClick={() => setSidebarOpen(!sidebarOpen)}
            >
              <Icon name="menu" />
            </button>
            <Icon name="folder" size={17} />
            <span>Workspace</span>
            <Icon name="chevron" size={13} />
            <strong>{doc ? title || 'Untitled document' : 'Documents'}</strong>
          </div>
          <div className="topbar-actions">
            {doc && (
              <>
                <button className="button quiet" onClick={() => void showVersions()}>
                  <Icon name="history" size={17} />
                  <span>Version history</span>
                </button>
                <div className="export-anchor">
                  <button
                    className="button primary"
                    onClick={() => void exportPdf()}
                    disabled={exportBusy}
                  >
                    <Icon name="download" size={17} />
                    {exportBusy ? 'Preparing…' : 'Export PDF'}
                    {pendingExports > 0 && <span className="count-badge">{pendingExports}</span>}
                  </button>
                  {exports.length > 0 && (
                    <button
                      className="icon-button"
                      aria-label="Show exports"
                      onClick={() => setExportOpen(!exportOpen)}
                    >
                      <Icon name="down" size={14} />
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            <Icon name="warning" />
            <span>{error}</span>
            {status === 'Conflict' ? (
              <button className="button small" onClick={() => void saveCopy()}>
                Save as a copy
              </button>
            ) : (
              status === 'Save failed' && (
                <button
                  className="button small"
                  onClick={() =>
                    void flush()
                      .then(() => setError(''))
                      .catch((e) => setError(message(e)))
                  }
                >
                  Retry save
                </button>
              )
            )}
            <button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {loading && <div className="loading-bar" role="status" aria-label="Loading document" />}
        {doc ? (
          <>
            <div className="editor-workspace">
              <div className="editor-column">
                <div className="document-meta">
                  <span className="document-type">
                    <Icon name="document" size={14} />
                    DOCUMENT
                  </span>
                  <span
                    className={`save-status ${status === 'Saved' ? 'saved' : status === 'Saving' ? '' : 'failed'}`}
                    role="status"
                  >
                    {status === 'Saved' ? (
                      <Icon name="check" size={14} />
                    ) : status === 'Saving' ? (
                      <span className="saving-dot" />
                    ) : (
                      <Icon name="warning" size={14} />
                    )}
                    {status === 'Saved'
                      ? 'All changes saved'
                      : status === 'Saving'
                        ? 'Saving changes…'
                        : status}
                  </span>
                </div>
                <section className="document-paper" aria-label="Document editor">
                  <div className="document-heading">
                    <span className="eyebrow">
                      MY WORKSPACE <span>/</span> DOCUMENTS
                    </span>
                    <textarea
                      className="document-title"
                      aria-label="Document title"
                      value={title}
                      rows={2}
                      maxLength={200}
                      placeholder="Untitled document"
                      onChange={(event) => {
                        setTitle(event.target.value.replace(/\n/g, ''));
                        if (save.current) {
                          save.current.title = event.target.value.replace(/\n/g, '');
                          save.current.changed();
                        }
                      }}
                    />
                    <div className="document-byline">
                      <span className="mini-avatar">SC</span>
                      <span>Personal workspace</span>
                      <i /> <span>{relativeDate(doc.created_at)}</span>
                      <span className="reading-time">
                        {Math.max(1, Math.ceil(wordCount / 220))} min read
                      </span>
                    </div>
                  </div>
                  <div className="format-toolbar" role="toolbar" aria-label="Text formatting">
                    <select
                      aria-label="Block format"
                      value={currentEditor?.block() ?? 'paragraph'}
                      onChange={(event) => currentEditor?.format(event.target.value)}
                    >
                      <option value="paragraph">Normal text</option>
                      {[1, 2, 3, 4, 5, 6].map((level) => (
                        <option value={`h${level}`} key={level}>
                          Heading {level}
                        </option>
                      ))}
                      <option value="code_block">Code block</option>
                      <option value="table_cell">Table cell</option>
                      <option value="table_header">Table header</option>
                    </select>
                    <div className="tool-group">
                      {[
                        { name: 'strong', label: 'Bold', text: <b>B</b> },
                        { name: 'em', label: 'Italic', text: <i>I</i> },
                        { name: 'strikethrough', label: 'Strikethrough', text: <s>S</s> },
                      ].map((item) => (
                        <button
                          key={item.name}
                          className={`icon-button format-letter ${currentEditor?.activeMark(item.name) ? 'active' : ''}`}
                          aria-label={item.label}
                          aria-pressed={currentEditor?.activeMark(item.name) ?? false}
                          title={item.label}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => currentEditor?.format(item.name)}
                        >
                          {item.text}
                        </button>
                      ))}
                      <button
                        className="icon-button"
                        aria-label="Inline code"
                        title="Inline code"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => currentEditor?.format('code')}
                      >
                        <Icon name="code" size={17} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label="Insert link"
                        title="Insert link (Ctrl+K)"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={openLink}
                      >
                        <Icon name="link" size={17} />
                      </button>
                    </div>
                    <div className="tool-group">
                      <button
                        className="icon-button"
                        aria-label="Bullet list"
                        title="Bullet list"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => currentEditor?.format('bullet_list')}
                      >
                        <Icon name="list" size={18} />
                      </button>
                      <button
                        className="icon-button format-letter"
                        aria-label="Numbered list"
                        title="Numbered list"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => currentEditor?.format('ordered_list')}
                      >
                        1.
                      </button>
                      <button
                        className="icon-button"
                        aria-label="Blockquote"
                        title="Blockquote"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => currentEditor?.format('blockquote')}
                      >
                        <Icon name="quote" size={17} />
                      </button>
                    </div>
                    <div className="tool-group">
                      <button
                        className="icon-button"
                        aria-label="Insert image"
                        title="Insert image"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => imageInput.current?.click()}
                      >
                        <Icon name="image" size={18} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label="Insert table"
                        title="Insert table"
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => currentEditor?.table()}
                      >
                        <Icon name="table" size={17} />
                      </button>
                    </div>
                    <div className="toolbar-spacer" />
                    <button
                      className="icon-button"
                      aria-label="Undo document edit"
                      title="Undo"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => currentEditor?.format('undo')}
                    >
                      <Icon name="undo" size={16} />
                    </button>
                    <button
                      className="icon-button"
                      aria-label="Redo document edit"
                      title="Redo"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => currentEditor?.format('redo')}
                    >
                      <Icon name="redo" size={16} />
                    </button>
                  </div>
                  {currentEditor &&
                    ['table_cell', 'table_header'].includes(currentEditor.block()) && (
                      <div className="table-controls">
                        {[
                          { id: 'row', label: '+ Row' },
                          { id: 'column', label: '+ Column' },
                          { id: 'deleteRow', label: 'Remove row' },
                          { id: 'deleteColumn', label: 'Remove column' },
                          { id: 'deleteTable', label: 'Remove table' },
                        ].map((action) => (
                          <button
                            className="text-button"
                            key={action.id}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => currentEditor.table(action.id)}
                          >
                            {action.label}
                          </button>
                        ))}
                      </div>
                    )}
                  <div ref={host} className="editor-host" />
                  <div className="paper-end">
                    <span />
                    End of document
                    <span />
                  </div>
                </section>
                <footer className="document-footer">
                  <span>
                    {wordCount.toLocaleString()} words<span className="footer-dot">·</span>Markdown
                    document
                  </span>
                  <span>
                    <Icon name="check" size={13} />
                    Saved locally, made to share
                  </span>
                </footer>
              </div>
              <aside className="outline">
                <span className="outline-label">ON THIS PAGE</span>
                {headings
                  .filter((item) => item.level <= 3)
                  .map((item, index) => (
                    <button
                      key={`${item.pos}-${index}`}
                      className={item.level === 1 ? 'outline-title' : ''}
                      style={{
                        paddingLeft: `calc(var(--space-3) * ${Math.min(2, item.level - 1)})`,
                      }}
                      onClick={() => {
                        const node = currentEditor?.view.nodeDOM(item.pos);
                        if (node instanceof HTMLElement)
                          node.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                    >
                      {item.text || 'Untitled section'}
                    </button>
                  ))}
                {!headings.length && <p>Add headings to navigate your document.</p>}
                <div className="outline-help">
                  <Icon name="spark" size={16} />
                  <p>
                    Write naturally.
                    <br />
                    Markdown does the rest.
                  </p>
                  <kbd>#</kbd> heading <kbd>**</kbd> bold
                </div>
              </aside>
            </div>
          </>
        ) : (
          !loading && (
            <div className="empty-state">
              <span className="empty-illustration">
                <Icon name="document" size={48} />
              </span>
              <span className="eyebrow">YOUR NEXT GREAT GUIDE STARTS HERE</span>
              <h1>Ideas, made clear.</h1>
              <p>
                Write a document, give your screenshots a little context,
                <br />
                and turn it all into a beautiful PDF.
              </p>
              <button className="button primary" onClick={() => void create()}>
                <Icon name="plus" />
                Create your first document
              </button>
              <button className="text-button" onClick={() => importInput.current?.click()}>
                or import a markdown file
              </button>
            </div>
          )
        )}
      </main>
      {exportOpen && (
        <section className="export-panel" aria-label="PDF exports">
          <div className="panel-heading">
            <div>
              <Icon name="download" size={18} />
              <strong>Your exports</strong>
            </div>
            <button
              className="icon-button"
              aria-label="Close exports"
              onClick={() => setExportOpen(false)}
            >
              <Icon name="close" size={17} />
            </button>
          </div>
          <p className="muted">Keep writing. We’ll prepare your PDF in the background.</p>
          {exports.map((job) => (
            <div className="export-item" key={job.id}>
              <span className={`export-icon ${job.status}`}>
                <Icon
                  name={
                    job.status === 'done' ? 'check' : job.status === 'failed' ? 'warning' : 'clock'
                  }
                  size={18}
                />
              </span>
              <div>
                <strong>
                  {job.status === 'done'
                    ? 'Your PDF is ready'
                    : job.status === 'queued'
                      ? 'Waiting in queue'
                      : job.status === 'running'
                        ? 'Creating your PDF…'
                        : 'Export failed'}
                </strong>
                <small>
                  {job.error ||
                    `${job.title ?? 'Document'} · ` +
                      new Date(job.created_at).toLocaleTimeString(undefined, {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                </small>
              </div>
              {job.status === 'done' ? (
                <a className="text-button" href={`/api/exports/${job.id}/download`} download>
                  Download
                </a>
              ) : job.status === 'failed' ? (
                <button className="text-button" onClick={() => void retryExport(job.id)}>
                  Retry
                </button>
              ) : (
                <span className="spinner" />
              )}
            </div>
          ))}
        </section>
      )}
      {versionsOpen && (
        <aside
          className={`history-panel ${previewVersion ? 'with-preview' : ''}`}
          aria-label="Version history"
        >
          <div className="panel-heading">
            <div>
              <Icon name="history" size={19} />
              <strong>Version history</strong>
            </div>
            <button
              className="icon-button"
              aria-label="Close version history"
              onClick={() => {
                setVersionsOpen(false);
                setPreviewVersion(undefined);
              }}
            >
              <Icon name="close" size={18} />
            </button>
          </div>
          <p className="muted">Every snapshot includes your text, images, and annotations.</p>
          <div className="version-save">
            <input
              aria-label="Version label"
              placeholder="Name this version (optional)"
              value={versionLabel}
              maxLength={200}
              onChange={(event) => setVersionLabel(event.target.value)}
            />
            <button
              className="button primary small"
              disabled={versionBusy}
              onClick={() => void saveVersion()}
            >
              <Icon name="plus" size={15} />
              Save version
            </button>
          </div>
          {previewVersion ? (
            <>
              <div className="version-preview-heading">
                <button className="text-button" onClick={() => setPreviewVersion(undefined)}>
                  ← All versions
                </button>
                <strong>{previewVersion.label}</strong>
                <button
                  className="button primary small"
                  disabled={versionBusy}
                  onClick={() => void restoreVersion()}
                >
                  Restore this version
                </button>
              </div>
              <p className="version-restore-note">
                A snapshot of your current work is saved before restoring.
              </p>
              <ReadOnlyVersion version={previewVersion} />
            </>
          ) : (
            <div className="version-list">
              {versions.length ? (
                versions.map((version) => (
                  <button
                    className="version-item"
                    key={version.id}
                    onClick={() =>
                      void api<VersionRecord>(`/api/documents/${doc!.id}/versions/${version.id}`)
                        .then(setPreviewVersion)
                        .catch((e) => setError(message(e)))
                    }
                  >
                    <span className="version-timeline">
                      <Icon name="clock" size={16} />
                    </span>
                    <div>
                      <strong>{version.label}</strong>
                      <small>{new Date(version.created_at).toLocaleString()}</small>
                    </div>
                    <Icon name="chevron" size={15} />
                  </button>
                ))
              ) : (
                <div className="history-empty">
                  <Icon name="history" size={30} />
                  <strong>A fresh start.</strong>
                  <p>
                    Save your first version, or keep writing. Changed documents get a snapshot every
                    minute.
                  </p>
                </div>
              )}
            </div>
          )}
        </aside>
      )}
      {dialog && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setDialog(null);
          }}
        >
          <section className="dialog" role="dialog" aria-modal="true" aria-label={dialog.title}>
            <div className="panel-heading">
              <h2>{dialog.title}</h2>
              <button
                className="icon-button"
                aria-label="Close dialog"
                onClick={() => setDialog(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            {dialog.body}
          </section>
        </div>
      )}
      {linkOpen && (
        <div
          className="dialog-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setLinkOpen(false);
          }}
        >
          <form
            className="dialog link-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="Edit link"
            onSubmit={(event) => {
              event.preventDefault();
              if (editor.current?.link(linkUrl, linkText)) setLinkOpen(false);
            }}
          >
            <div className="panel-heading">
              <h2>Add a link</h2>
              <button
                className="icon-button"
                type="button"
                aria-label="Close link editor"
                onClick={() => setLinkOpen(false)}
              >
                <Icon name="close" />
              </button>
            </div>
            <label className="field">
              Display text
              <input value={linkText} onChange={(event) => setLinkText(event.target.value)} />
            </label>
            <label className="field">
              Link URL
              <input
                autoFocus
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                placeholder="https://example.com"
              />
            </label>
            <div className="dialog-actions">
              <button
                className="button"
                type="button"
                onClick={() => {
                  editor.current?.link('', '');
                  setLinkOpen(false);
                }}
              >
                Remove link
              </button>
              <button className="button primary">Apply link</button>
            </div>
          </form>
        </div>
      )}
      <input
        className="sr-only"
        ref={imageInput}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/avif,image/gif,image/tiff"
        aria-label="Upload images"
        onChange={(event) => {
          void editor.current?.insertFiles(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      <input
        className="sr-only"
        ref={importInput}
        type="file"
        multiple
        accept=".md,image/*"
        aria-label="Import markdown and images"
        onChange={(event) => {
          void importMarkdown(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
      <input
        className="sr-only"
        ref={(element) => {
          importFolderInput.current = element;
          element?.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        aria-label="Import document folder"
        onChange={(event) => {
          void importMarkdown(Array.from(event.target.files ?? []));
          event.target.value = '';
        }}
      />
    </div>
  );
}
