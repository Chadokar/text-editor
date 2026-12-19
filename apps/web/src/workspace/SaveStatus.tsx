import { useState, useSyncExternalStore } from 'react';
import { Icon } from '../icons';
import type { SaveStatus as SaveStatusName } from '../persistence';
import { Dialog } from '../ui/Dialog';
import type { DocumentSession } from './useDocuments';

const offlineHelp = 'Edits are kept in this browser and will sync when the server is reachable';
const icons = { Saved: 'check', Offline: 'offline', 'Save failed': 'warning', Conflict: 'warning' };
const labels: Record<SaveStatusName, string> = {
  Saved: 'All changes saved',
  Saving: 'Saving…',
  Offline: 'Offline',
  'Save failed': 'Save failed',
  Conflict: 'Needs attention',
};
const retry = (session: DocumentSession) => {
  void session.flush().catch(() => {});
};
export function TitleInput({ session }: { session: DocumentSession }) {
  const title = useSyncExternalStore(session.subscribe, () => session.save.title);
  return (
    <span className="topbar-title" data-value={title || 'Untitled document'}>
      <input
        aria-label="Document title"
        maxLength={200}
        title="Follows the first heading until you rename it"
        value={title}
        size={1}
        placeholder="Untitled document"
        onChange={(event) => session.rename(event.target.value)}
        onBlur={() => {
          if (!session.save.title.trim()) session.rename('Untitled document');
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            session.editor.focus();
          }
        }}
      />
    </span>
  );
}
export function SaveStatus({ session }: { session: DocumentSession }) {
  const status = useSyncExternalStore(session.subscribe, () => session.status.status);
  return (
    <div
      className={`save-status ${status === 'Saved' || status === 'Saving' ? '' : 'attention'}`}
      role="status"
      aria-live="polite"
      title={status === 'Offline' ? offlineHelp : undefined}
    >
      {status === 'Saving' ? <i className="spinner" /> : <Icon name={icons[status]} size={14} />}
      <span className="save-label">{labels[status]}</span>
      {status === 'Save failed' && (
        <button className="text-button" onClick={() => retry(session)}>
          Retry
        </button>
      )}
    </div>
  );
}
export function Notice({
  session,
  onCopy,
  onUseOther,
}: {
  session: DocumentSession;
  onCopy: () => void;
  onUseOther: () => void;
}) {
  useSyncExternalStore(
    session.subscribe,
    () => `${session.save.status === 'Conflict'}:${session.status.status}:${session.status.error}`,
  );
  const [confirm, setConfirm] = useState(false);
  const { status, error } = session.status;
  if (status === 'Saved' || status === 'Saving') return null;
  return (
    <>
      <div className="save-notice" role="alert">
        <Icon name={status === 'Offline' ? 'offline' : 'warning'} size={18} />
        {status === 'Conflict' &&
          (session.save.status === 'Conflict' ? (
            <>
              <div>
                <strong>This document was changed in another tab or window.</strong>
                <p>Your version is kept in this browser.</p>
              </div>
              <button className="button primary small" onClick={onCopy}>
                Save as a copy
              </button>
              <button className="button small" onClick={() => setConfirm(true)}>
                Use the other version
              </button>
            </>
          ) : (
            <p>One image was edited somewhere else. Open it to keep your edits as a copy.</p>
          ))}
        {status === 'Offline' && (
          <>
            <div>
              <strong>{navigator.onLine ? "The server can't be reached" : "You're offline"}</strong>
              <p>
                Keep writing. Edits are stored in this browser and sync when the connection returns.
              </p>
            </div>
            <button className="button small" onClick={() => retry(session)}>
              Try now
            </button>
          </>
        )}
        {status === 'Save failed' && (
          <>
            <p>{error}</p>
            <button className="button small" onClick={() => retry(session)}>
              Retry save
            </button>
          </>
        )}
      </div>
      {confirm && (
        <Dialog title="Use the other version?" onClose={() => setConfirm(false)}>
          <p>Your unsaved edits will be discarded and the server version will be loaded.</p>
          <div className="dialog-actions">
            <button className="button" data-autofocus onClick={() => setConfirm(false)}>
              Cancel
            </button>
            <button
              className="button destructive"
              onClick={() => {
                setConfirm(false);
                onUseOther();
              }}
            >
              Use the other version
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
