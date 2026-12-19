import { useSyncExternalStore } from 'react';
import { Icon } from '../icons';
import { IconButton } from './Button';

type Action = { label: string } & ({ onSelect: () => void } | { href: string });
type Toast = { id: number; text: string; tone: 'info' | 'error'; action?: Action };

let toasts: Toast[] = [],
  sequence = 0;
const listeners = new Set<() => void>();
const publish = (next: Toast[]) => {
  toasts = next;
  listeners.forEach((listener) => listener());
};
const dismiss = (id: number) => publish(toasts.filter((toast) => toast.id !== id));

/** Shows a brief message. Errors stay until dismissed or replaced by newer messages. */
export function notify(text: string, options: { tone?: 'info' | 'error'; action?: Action } = {}) {
  const toast: Toast = {
    id: ++sequence,
    text,
    tone: options.tone ?? 'info',
    action: options.action,
  };
  publish([...toasts.filter((item) => item.text !== text), toast].slice(-3));
  if (toast.tone === 'info') setTimeout(() => dismiss(toast.id), toast.action ? 9000 : 5000);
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
          className={`toast ${toast.tone}`}
          key={toast.id}
          role={toast.tone === 'error' ? 'alert' : undefined}
        >
          <Icon name={toast.tone === 'error' ? 'warning' : 'check'} size={17} />
          <span>{toast.text}</span>
          {toast.action &&
            ('href' in toast.action ? (
              <a
                className="text-button"
                href={toast.action.href}
                download
                onClick={() => dismiss(toast.id)}
              >
                {toast.action.label}
              </a>
            ) : (
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  dismiss(toast.id);
                  (toast.action as { onSelect: () => void }).onSelect();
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
