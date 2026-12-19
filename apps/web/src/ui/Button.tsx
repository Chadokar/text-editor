import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { Icon } from '../icons';

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
/** Formats a portable shortcut such as `Mod+Shift+Z` for the current platform. */
export const shortcut = (keys: string) =>
  mac
    ? keys.replace('Mod', '⌘').replace('Shift', '⇧').replace('Alt', '⌥').replaceAll('+', '')
    : keys.replace('Mod', 'Ctrl');

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  label: string;
  icon?: string;
  size?: number;
  keys?: string;
  /** Marks a toggle button; leave undefined for plain actions. */
  pressed?: boolean;
  tooltip?: 'start' | 'center' | 'end';
  children?: ReactNode;
};
export function IconButton({
  label,
  icon,
  size = 17,
  keys,
  pressed,
  tooltip = 'center',
  className = '',
  children,
  ...button
}: Props) {
  return (
    <button
      type="button"
      {...button}
      className={`icon-button ${pressed ? 'active' : ''} ${className}`}
      aria-label={label}
      aria-pressed={pressed}
      aria-keyshortcuts={keys?.replace('Mod', mac ? 'Meta' : 'Control')}
    >
      {icon && <Icon name={icon} size={size} />}
      {children}
      <span className={`tooltip ${tooltip}`} aria-hidden="true">
        {label}
        {keys && <span>{shortcut(keys)}</span>}
      </span>
    </button>
  );
}

/** Arrow-key movement for `role="toolbar"` containers. */
export function toolbarKeys(event: KeyboardEvent<HTMLElement>) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  const target = event.target as HTMLElement;
  if (!step || !target.matches('button') || target.closest('[role="menu"]')) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
  event.preventDefault();
  items[(items.indexOf(target) + step + items.length) % items.length]?.focus();
}
