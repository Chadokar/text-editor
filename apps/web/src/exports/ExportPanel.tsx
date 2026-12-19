import { useRef, useState } from 'react';
import { Icon } from '../icons';
import { relativeTime } from '../library/dates';
import { IconButton } from '../ui/Button';
import { downloadUrl, running, type useExports } from './useExports';
import type { DocumentSession } from '../workspace/useDocuments';

const descriptions = {
  queued: 'Waiting for a free slot',
  running: 'Creating PDF…',
  done: 'Ready',
  failed: 'Failed',
};
type Exports = ReturnType<typeof useExports>;

function ExportPanel({ exports, onClose }: { exports: Exports; onClose: () => void }) {
  const [retrying, setRetrying] = useState<string[]>([]);
  const sorted = [...exports.jobs].sort(
    (a, b) => Number(running(b)) - Number(running(a)) || b.created_at.localeCompare(a.created_at),
  );
  return (
    <section
      className="export-panel"
      role="region"
      aria-label="PDF exports"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="panel-heading">
        <h2>PDF exports</h2>
        <IconButton label="Close exports" icon="close" onClick={onClose} />
      </div>
      {exports.pending > 0 && (
        <p className="muted">
          Keep writing. The PDF contains the document as it was when you exported it.
        </p>
      )}
      {sorted.length ? (
        <ul className="export-items">
          {sorted.map((job) => (
            <li key={job.id}>
              <div>
                <strong>{job.title ?? 'Document'}</strong>
                <small>
                  {relativeTime(job.created_at)} · {descriptions[job.status]}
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
                <a className="button primary small" href={downloadUrl(job.id)} download>
                  Download
                </a>
              )}
              {job.status === 'failed' && (
                <button
                  className="button small"
                  disabled={retrying.includes(job.id)}
                  onClick={() => {
                    setRetrying((ids) => [...ids, job.id]);
                    void exports
                      .retry(job.id)
                      .finally(() => setRetrying((ids) => ids.filter((id) => id !== job.id)));
                  }}
                >
                  Try again
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p>No exports yet. Export a PDF and it will appear here.</p>
      )}
      <footer className="muted">
        Exports stay here after a reload and are deleted after a week.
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
  return (
    <div className="export-anchor" ref={anchor}>
      <button
        className="button primary export-start"
        aria-label={exports.busy ? 'Preparing…' : 'Export PDF'}
        disabled={exports.busy}
        onClick={() => void exports.start(session)}
      >
        <Icon name="download" size={17} />
        <span className="control-label">{exports.busy ? 'Preparing…' : 'Export PDF'}</span>
      </button>
      <IconButton
        className="export-chevron"
        label="Show exports"
        icon="down"
        tooltip="end"
        aria-expanded={exports.open}
        onClick={() => exports.show(!exports.open)}
      >
        {exports.pending > 0 ? (
          <span className="export-count">{exports.pending}</span>
        ) : exports.unseen ? (
          <span className="export-ready" />
        ) : null}
      </IconButton>
      {exports.open && (
        <ExportPanel
          exports={exports}
          onClose={() => {
            exports.show(false);
            anchor.current?.querySelector<HTMLButtonElement>('.export-chevron')?.focus();
          }}
        />
      )}
    </div>
  );
}
