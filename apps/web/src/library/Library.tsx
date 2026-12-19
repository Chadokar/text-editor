import { memo, useEffect, useRef, useState } from 'react';
import { Icon } from '../icons';
import { Dialog } from '../ui/Dialog';
import { IconButton } from '../ui/Button';
import { Menu } from '../ui/Menu';
import type { LibraryDocument } from '../workspace/useDocuments';
import { dayGroup, relativeTime } from './dates';

type Props = {
  documents: LibraryDocument[];
  active?: string;
  mobile: boolean;
  onClose: () => void;
  onCreate: () => void;
  onImport: () => void;
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
};

function Highlight({ title, words }: { title: string; words: string[] }) {
  if (!words.length) return title;
  const lower = title.toLowerCase();
  const matches = new Uint8Array(title.length);
  for (const word of words)
    for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + word.length))
      matches.fill(1, at, at + word.length);
  const parts = [];
  let start = 0;
  for (let end = 1; end <= title.length; end++)
    if (matches[end] !== matches[start]) {
      const part = title.slice(start, end);
      parts.push(matches[start] ? <mark key={start}>{part}</mark> : part);
      start = end;
    }
  return parts;
}

function positionMenu(menu: HTMLElement) {
  const trigger = menu.previousElementSibling;
  if (!(trigger instanceof HTMLElement)) return;
  const anchor = trigger.getBoundingClientRect();
  const rail = trigger.closest('.library')!.getBoundingClientRect();
  const below = anchor.bottom + 4;
  const top =
    below + menu.offsetHeight < rail.bottom - 34
      ? below
      : Math.max(rail.top + 4, anchor.top - menu.offsetHeight - 4);
  menu.style.setProperty('--library-menu-top', `${top}px`);
  menu.style.setProperty(
    '--library-menu-left',
    `${Math.max(rail.left + 4, anchor.right - menu.offsetWidth)}px`,
  );
}

export const Library = memo(function Library(props: Props) {
  const {
    documents,
    active,
    mobile,
    onClose,
    onCreate,
    onImport,
    onOpen,
    onDuplicate,
    onRename,
    onDelete,
  } = props;
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string>();
  const [deleting, setDeleting] = useState<LibraryDocument>();
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLElement>(null);
  const cancel = useRef(false);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const groups = new Map<string, LibraryDocument[]>();
  for (const item of documents) {
    if (!words.every((word) => item.title.toLowerCase().includes(word))) continue;
    const group = dayGroup(item.updated_at);
    const entries = groups.get(group);
    if (entries) entries.push(item);
    else groups.set(group, [item]);
  }
  useEffect(() => {
    if (mobile) search.current?.focus();
    const key = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        mobile &&
        !event.defaultPrevented &&
        !document.querySelector('dialog[open]')
      )
        onClose();
      if (
        event.key === '/' &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !(event.target as Element)?.closest('input, textarea, select, [contenteditable="true"]') &&
        !document.querySelector('dialog[open]')
      ) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [mobile, onClose]);

  return (
    <aside className="library" id="document-library" aria-label="Document library">
      <a className="library-brand" href="/">
        <svg
          viewBox="0 0 24 24"
          width="24"
          height="24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M5 3h9l5 5v13H5zM14 3v5h5M9 12v5h6" />
        </svg>
        Trupeer <span className="muted">Studio</span>
      </a>
      <div className="library-actions">
        <button className="button primary" onClick={onCreate}>
          New document
        </button>
        <button className="button quiet" aria-label="Import document" onClick={onImport}>
          <Icon name="upload" />
          Import
        </button>
      </div>
      <div className="library-search">
        <Icon name="search" size={16} />
        <input
          ref={search}
          aria-label="Search documents"
          placeholder="Search documents"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = list.current?.querySelector<HTMLButtonElement>('.document-link');
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              first?.focus();
            }
            if (event.key === 'Enter') first?.click();
            if (event.key === 'Escape' && query) {
              event.stopPropagation();
              setQuery('');
            }
          }}
        />
        {query ? (
          <IconButton
            label="Clear search"
            icon="close"
            size={14}
            onClick={() => {
              setQuery('');
              search.current?.focus();
            }}
          />
        ) : (
          <kbd>/</kbd>
        )}
      </div>
      <nav
        className="document-list"
        aria-label="Documents"
        ref={list}
        onFocusCapture={(event) => {
          const menu = (event.target as HTMLElement).closest<HTMLElement>('.menu');
          if (menu) positionMenu(menu);
        }}
        onScroll={(event) => {
          const menu = event.currentTarget.querySelector<HTMLElement>('.menu');
          if (menu) positionMenu(menu);
        }}
      >
        {['Today', 'Yesterday', 'Previous 7 days', 'Older'].map((group) => {
          const entries = groups.get(group);
          if (!entries) return null;
          return (
            <section key={group}>
              <h2>{group}</h2>
              {entries.map((item) => (
                <div
                  key={item.id}
                  className={`document-item ${active === item.id ? 'selected' : ''}`}
                >
                  {editing === item.id ? (
                    <input
                      className="input"
                      aria-label="Document name"
                      autoFocus
                      maxLength={200}
                      defaultValue={item.title}
                      onFocus={(event) => event.currentTarget.select()}
                      onBlur={(event) => {
                        const title = event.currentTarget.value.trim();
                        if (!cancel.current && title && title !== item.title)
                          onRename(item.id, title);
                        setEditing(undefined);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.stopPropagation();
                          cancel.current = true;
                          event.currentTarget.blur();
                        }
                        if (event.key === 'Enter') event.currentTarget.blur();
                      }}
                    />
                  ) : (
                    <button
                      className="document-link"
                      aria-current={active === item.id ? 'page' : undefined}
                      onClick={() => onOpen(item.id)}
                      onKeyDown={(event) => {
                        const items = [
                          ...(list.current?.querySelectorAll<HTMLButtonElement>('.document-link') ??
                            []),
                        ];
                        if (event.key === 'F2') {
                          event.preventDefault();
                          cancel.current = false;
                          setEditing(item.id);
                        }
                        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                          event.preventDefault();
                          const next =
                            items[
                              items.indexOf(event.currentTarget) +
                                (event.key === 'ArrowDown' ? 1 : -1)
                            ];
                          (next ?? search.current)?.focus();
                        }
                      }}
                    >
                      <span>
                        <Highlight title={item.title} words={words} />
                      </span>
                      <small>{relativeTime(item.updated_at)}</small>
                    </button>
                  )}
                  <Menu
                    label={`Actions for ${item.title}`}
                    trigger={<Icon name="more" />}
                    align="end"
                    triggerClass="icon-button document-more"
                    items={[
                      {
                        label: 'Rename',
                        icon: 'pencil',
                        hint: 'F2',
                        onSelect: () => {
                          cancel.current = false;
                          setEditing(item.id);
                        },
                      },
                      { label: 'Duplicate', icon: 'copy', onSelect: () => onDuplicate(item.id) },
                      {
                        label: 'Delete',
                        icon: 'trash',
                        danger: true,
                        onSelect: () => setDeleting(item),
                      },
                    ]}
                  />
                </div>
              ))}
            </section>
          );
        })}
        {!groups.size && (
          <div className="library-empty">
            <p>{query.trim() ? `No documents match "${query.trim()}"` : 'No documents yet.'}</p>
            {query.trim() && (
              <button className="text-button" onClick={() => setQuery('')}>
                Clear search
              </button>
            )}
          </div>
        )}
      </nav>
      <footer>
        <Icon name="folder" size={15} />
        Stored on this device
      </footer>
      {deleting && (
        <Dialog title={`Delete "${deleting.title}"?`} onClose={() => setDeleting(undefined)}>
          <p>The document and its version history will be removed. This cannot be undone.</p>
          <div className="dialog-actions">
            <button className="button" data-autofocus onClick={() => setDeleting(undefined)}>
              Cancel
            </button>
            <button
              className="button destructive"
              onClick={() => {
                onDelete(deleting.id);
                setDeleting(undefined);
              }}
            >
              Delete document
            </button>
          </div>
        </Dialog>
      )}
    </aside>
  );
});
