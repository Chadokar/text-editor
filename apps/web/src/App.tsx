import { useCallback, useEffect, useRef, useState } from 'react';
import { ExportControls } from './exports/ExportPanel';
import { useExports } from './exports/useExports';
import { History } from './history/History';
import { Icon } from './icons';
import { ImportDialog } from './library/ImportDialog';
import { droppedFiles, isMarkdown } from './library/importDocument';
import { Library } from './library/Library';
import { IconButton } from './ui/Button';
import { Toasts } from './ui/Toast';
import { ContextBar } from './workspace/ContextBar';
import { FormatToolbar } from './workspace/FormatToolbar';
import { LinkDialog } from './workspace/LinkDialog';
import { Outline } from './workspace/Outline';
import { Notice, SaveStatus, TitleInput } from './workspace/SaveStatus';
import { report, useDocuments } from './workspace/useDocuments';

export function App() {
  const [mobile, setMobile] = useState(() => matchMedia('(width < 900px)').matches);
  const [desktopLibrary, setDesktopLibrary] = useState(
    () => localStorage.getItem('studio-library-open') !== 'false',
  );
  const [drawer, setDrawer] = useState(false);
  const [history, setHistory] = useState(false);
  const [preview, setPreview] = useState(false);
  const [link, setLink] = useState(false);
  const [importFiles, setImportFiles] = useState<File[]>();
  const toggle = useRef<HTMLButtonElement>(null);
  const onLink = useCallback(() => setLink(true), []);
  const onImport = useCallback((files: File[]) => setImportFiles(files), []);
  const closeDrawer = useCallback(() => {
    setDrawer(false);
    toggle.current?.focus({ preventScroll: true });
  }, []);
  const opened = () => {
    setDrawer(false);
    setHistory(false);
    setPreview(false);
    setLink(false);
  };
  const library = useDocuments(opened, onLink, onImport);
  const { doc, session } = library;
  const exports = useExports(doc?.id);
  const libraryOpen = mobile ? drawer : desktopLibrary;

  useEffect(() => {
    const media = matchMedia('(width < 900px)');
    const change = () => {
      setMobile(media.matches);
      setDrawer(false);
    };
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  useEffect(() => {
    const isFileDrop = (event: DragEvent) => event.dataTransfer?.types.includes('Files');
    const over = (event: DragEvent) => {
      if (isFileDrop(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (!transfer || !isFileDrop(event) || (event.target as Element)?.closest('dialog')) return;
      const files = Array.from(transfer.files);
      const directories = Array.from(transfer.items).some(
        (item) => item.webkitGetAsEntry?.()?.isDirectory,
      );
      if (files.some(isMarkdown) || directories) {
        event.preventDefault();
        event.stopPropagation();
        void droppedFiles(transfer).then(onImport).catch(report);
      } else if (!(event.target as Element)?.closest('.document-content')) event.preventDefault();
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop, true);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop, true);
    };
  }, [onImport]);

  return (
    <div
      className={`app-shell ${libraryOpen && !mobile ? 'with-library' : ''} ${history ? 'with-history' : ''}`}
    >
      <a
        className="skip-link"
        href="#document"
        onClick={(event) => {
          event.preventDefault();
          if (preview) document.getElementById('version-preview')?.focus();
          else if (library.active.current) library.active.current.editor.focus();
          else document.getElementById('document')?.focus();
        }}
      >
        Skip to document
      </a>
      {libraryOpen && (
        <>
          {mobile && (
            <button
              className="drawer-scrim"
              tabIndex={-1}
              aria-label="Close library"
              onClick={closeDrawer}
            />
          )}
          <Library
            documents={library.documents}
            active={doc?.id}
            mobile={mobile}
            onClose={closeDrawer}
            onCreate={library.create}
            onImport={() => onImport([])}
            onOpen={library.open}
            onRename={library.rename}
            onDuplicate={library.duplicate}
            onDelete={library.remove}
          />
        </>
      )}
      <header className="topbar">
        <div className="topbar-left">
          <IconButton
            ref={toggle}
            label={libraryOpen ? 'Hide library' : 'Show library'}
            icon="sidebar"
            tooltip="start"
            aria-controls="document-library"
            aria-expanded={libraryOpen}
            onClick={() => {
              if (mobile) {
                if (drawer) closeDrawer();
                else setDrawer(true);
              } else {
                localStorage.setItem('studio-library-open', String(!desktopLibrary));
                setDesktopLibrary(!desktopLibrary);
              }
            }}
          />
          {session && (
            <>
              <TitleInput session={session} />
              <SaveStatus session={session} />
            </>
          )}
        </div>
        {session && (
          <div className="topbar-actions">
            <button
              className="button quiet history-toggle"
              aria-label="Version history"
              aria-expanded={history}
              onClick={() => {
                setHistory(!history);
                if (history) setPreview(false);
              }}
            >
              <Icon name="history" size={17} />
              <span className="control-label">Version history</span>
            </button>
            <ExportControls exports={exports} session={session} />
          </div>
        )}
      </header>
      <main id="document" tabIndex={-1} className="main-area" inert={preview || (mobile && drawer)}>
        {session && <FormatToolbar editor={session.editor} onLink={onLink} />}
        {session && (
          <Notice session={session} onCopy={library.saveCopy} onUseOther={library.useOther} />
        )}
        {doc ? (
          <div className="writing-workspace">
            <section className="document-paper" aria-label="Document editor">
              <div className="editor-host" ref={library.host} />
              {session && <ContextBar editor={session.editor} onLink={onLink} />}
            </section>
            {session && !history && <Outline key={session.save.doc.id} editor={session.editor} />}
          </div>
        ) : library.loading ? (
          <p className="workspace-loading" role="status">
            Loading documents…
          </p>
        ) : (
          <div className="workspace-empty">
            <h1>Start with a blank page or bring your Markdown</h1>
            <p className="muted">
              Write a new document or import an existing Markdown file with its images.
            </p>
            <div>
              <button className="button primary" onClick={library.create}>
                New document
              </button>
              <button
                className="button secondary"
                aria-label="Import document"
                onClick={() => onImport([])}
              >
                Import
              </button>
            </div>
          </div>
        )}
      </main>
      {session && history && (
        <History
          key={session.save.doc.id}
          session={session}
          onClose={() => setHistory(false)}
          onPreview={setPreview}
          onRestore={(document, title) => {
            if (library.active.current === session) library.apply(document, false, false, title);
          }}
        />
      )}
      {session && link && <LinkDialog editor={session.editor} onClose={() => setLink(false)} />}
      {importFiles && (
        <ImportDialog
          key={importFiles.map((file) => file.name).join('|')}
          initial={importFiles}
          onClose={() => setImportFiles(undefined)}
          onImport={library.importDocument}
        />
      )}
      <Toasts />
    </div>
  );
}
