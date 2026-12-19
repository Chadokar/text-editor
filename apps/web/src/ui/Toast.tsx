import { useSyncExternalStore } from 'react';
import { Icon } from '../icons';
import { IconButton } from './Button';

type Action = { label: string; href?: string; onSelect?: () => void };
type Options = {
  tone?: 'info' | 'error';
  action?: Action;
  /** Shows a spinner for work that is still going on. */
  busy?: boolean;
  /** A later message with the same key takes this one's place. */
  key?: string;
};
type Toast = Options & { id: number; text: string };

let toasts: Toast[] = [],
  sequence = 0;
const listeners = new Set<() => void>();
const publish = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((listener) => listener());
};
const dismiss = (id: number) => publish(toasts.filter((toast) => toast.id !== id));

/** Shows a brief message. Errors stay until dismissed or replaced by newer messages. */
export function notify(text: string, options: Options = {}) {
  const toast: Toast = { ...options, id: ++sequence, text };
  publish(
    [
      ...toasts.filter((item) => item.text !== text && (!toast.key || item.key !== toast.key)),
      toast,
    ].slice(-3),
  );
  if (toast.tone !== 'error') setTimeout(() => dismiss(toast.id), toast.action ? 9000 : 5000);
}

export function Toasts() {
  const items = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="region" aria-label="Notifications" aria-live="polite">
      {items.map((toast) => (
        <div
          className={`toast ${toast.tone ?? ''}`}
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : undefined}
        >
          {toast.busy ? (
            <i className="spinner" />
          ) : (
            <Icon name={toast.tone === 'error' ? 'warning' : 'check'} size={17} />
          )}
          <span>{toast.text}</span>
          {toast.action &&
            (toast.action.href ? (
              <a
                className="text-button"
                href={toast.action.href}
                download
                onClick={() => {
                  dismiss(toast.id);
                  toast.action?.onSelect?.();
                }}
              >
                {toast.action.label}
              </a>
            ) : (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  dismiss(toast.id);
                  toast.action?.onSelect?.();
                }}
              >
                {toast.action.label}
              </button>
            ))}
          <IconButton
            label="Dismiss"
            icon="close"
            size={15}
            tooltip="end"
            onClick={() => dismiss(toast.id)}
          />
        </div>
      ))}
    </div>
  );
}
