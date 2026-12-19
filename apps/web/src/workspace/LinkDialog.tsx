import { useId, useState } from 'react';
import { safeLink } from '@editor/shared';
import type { RichEditor } from '../editor/editor';
import { Dialog } from '../ui/Dialog';

export function LinkDialog({ editor, onClose }: { editor: RichEditor; onClose: () => void }) {
  const [original] = useState(() => editor.linkInfo());
  const [text, setText] = useState(original.text);
  const [url, setUrl] = useState(original.href);
  const [error, setError] = useState('');
  const errorId = useId();
  const close = () => {
    onClose();
    requestAnimationFrame(() => {
      if (!editor.view.isDestroyed) editor.focus();
    });
  };
  return (
    <Dialog title={original.href ? 'Edit link' : 'Add link'} onClose={close}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const value = url.trim();
          const href = /^(?:[\w-]+\.)+[a-z]{2,}(?=[/:?#]|$)/i.test(value)
            ? `https://${value}`
            : value;
          let valid = safeLink(href);
          if (valid && /^https?:/i.test(href)) {
            try {
              new URL(href);
            } catch {
              valid = false;
            }
          }
          if (!valid) {
            setError('Enter a valid web address, email link, or relative path.');
            return;
          }
          if (editor.link(href, text)) close();
        }}
      >
        <label className="field">
          Display text
          <input className="input" value={text} onChange={(event) => setText(event.target.value)} />
        </label>
        <label className="field">
          Link URL
          <input
            className="input"
            data-autofocus
            value={url}
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              setUrl(event.target.value);
              setError('');
            }}
          />
        </label>
        {error && (
          <p id={errorId} className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          {original.href && (
            <button
              className="button quiet"
              type="button"
              onClick={() => {
                editor.link('', '');
                close();
              }}
            >
              Remove link
            </button>
          )}
          <button className="button" type="button" onClick={close}>
            Cancel
          </button>
          <button className="button primary">Apply link</button>
        </div>
      </form>
    </Dialog>
  );
}
