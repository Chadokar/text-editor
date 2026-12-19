import { useEffect, useRef, useState } from 'react';
import type { ExportRecord } from '@editor/shared';
import { Icon } from '../icons';
import { clockTime, historyDay } from '../library/dates';
import { IconButton } from '../ui/Button';
import { downloadUrl, type useExports } from './useExports';
import type { DocumentSession } from '../workspace/useDocuments';

const descriptions = {
  queued: 'Waiting for a free slot',
  running: 'Creating PDF…',
  done: 'Ready',
  failed: 'Failed',
};
type Exports = ReturnType<typeof useExports>;

function ExportItem({
  job,
  exports,
  current,
  latest,
}: {
  job: ExportRecord;
  exports: Exports;
  current?: boolean;
  latest?: boolean;
}) {
  const [retrying, setRetrying] = useState(false);
  const title = job.title ?? 'Document';
  const time = `${historyDay(job.created_at)}, ${clockTime(job.created_at)}`;
  return (
    <li>
      <div>
        <strong>{current ? time : title}</strong>
        <small>
          {!current && `${time} · `}
          {descriptions[job.status]}
        </small>
        {job.status === 'running' && <progress aria-label="Creating PDF" />}
        {job.status === 'failed' && (
          <>
            <p>
              {job.error &&
              job.error.length <= 120 &&
              !/timeout|browserType|page\.|call log/i.test(job.error)
                ? job.error
                : 'The PDF could not be created.'}
            </p>
            <small>Uses the document as it was when you exported it.</small>
          </>
        )}
      </div>
      {job.status === 'done' && (
        <a
          className={`button small ${latest ? 'primary' : ''}`}
          href={downloadUrl(job.id)}
          aria-label={`Download "${title}" from ${time}`}
          download
        >
          Download
        </a>
      )}
      {job.status === 'failed' && (
        <button
          className="button small"
          disabled={retrying}
          onClick={() => {
            setRetrying(true);
            void exports.retry(job.id).finally(() => setRetrying(false));
          }}
        >
          Try again
        </button>
      )}
    </li>
  );
}

function ExportPanel({
  exports,
  documentId,
  onClose,
}: {
  exports: Exports;
  documentId: string;
  onClose: () => void;
}) {
  const sorted = [...exports.jobs].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const current = sorted.filter((job) => job.document_id === documentId);
  const others = sorted.filter((job) => job.document_id !== documentId);
  return (
    <section className="export-panel" role="region" aria-label="PDF exports">
      <div className="panel-heading">
        <h2>PDF exports</h2>
        <IconButton label="Close exports" icon="close" onClick={onClose} />
      </div>
      <div>
        <h3>This document</h3>
        {current.length ? (
          <ul className="export-items">
            {current.map((job, index) => (
              <ExportItem key={job.id} job={job} exports={exports} current latest={!index} />
            ))}
          </ul>
        ) : (
          <p className="muted">No exports yet. Export a PDF and it will appear here.</p>
        )}
      </div>
      {others.length > 0 && (
        <div>
          <h3>Other documents</h3>
          <ul className="export-items">
            {others.map((job) => (
              <ExportItem key={job.id} job={job} exports={exports} />
            ))}
          </ul>
        </div>
      )}
      <footer className="muted">
        Each PDF keeps the document as it was when you exported it. Exports are deleted after a
        week.
      </footer>
    </section>
  );
}

export function ExportControls({
  exports,
  session,
}: {
  exports: Exports;
  session: DocumentSession;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const { open, show } = exports;
  function close() {
    show(false);
    anchor.current?.querySelector<HTMLButtonElement>('.export-chevron')?.focus();
  }
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target as Element).closest('.export-anchor, .toasts')) show(false);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  return (
    <div
      className="export-anchor"
      ref={anchor}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape') return;
        event.stopPropagation();
        close();
      }}
    >
      <button
        className="button primary export-start"
        aria-label={exports.busy ? 'Preparing…' : 'Export PDF'}
        disabled={exports.busy}
        onClick={() => void exports.start(session)}
      >
        <Icon name="document" size={17} />
        <span className="control-label">{exports.busy ? 'Preparing…' : 'Export PDF'}</span>
      </button>
      <IconButton
        className="export-chevron"
        label="Show exports"
        icon="down"
        tooltip="end"
        aria-expanded={open}
        onClick={() => show(!open)}
      >
        {exports.pending > 0 ? (
          <span className="export-count">{exports.pending}</span>
        ) : exports.unseen.length ? (
          <span className="export-ready" />
        ) : null}
      </IconButton>
      {open && <ExportPanel exports={exports} documentId={session.save.doc.id} onClose={close} />}
    </div>
  );
}
