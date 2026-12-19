import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Icon } from '../icons';

export type MenuItem = {
  label: string;
  icon?: string;
  /** Secondary text, such as a formatted shortcut. */
  hint?: string;
  danger?: boolean;
  /** Set for menus that choose one value. */
  checked?: boolean;
  className?: string;
  onSelect: () => void;
};

/** Button and popup menu with the standard menu keyboard model. */
export function Menu({
  label,
  trigger,
  triggerClass = 'icon-button',
  align = 'start',
  items,
}: {
  label: string;
  trigger: ReactNode;
  triggerClass?: string;
  align?: 'start' | 'end';
  items: MenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const options = list.current!;
    const first =
      options.querySelector<HTMLElement>('[aria-checked="true"]') ??
      options.querySelector<HTMLElement>('button');
    first?.focus({ preventScroll: true });
    // Center the current choice in a long list without moving the page.
    if (first)
      options.scrollTop = first.offsetTop - (options.clientHeight - first.offsetHeight) / 2;
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  };
  const keyDown = (event: KeyboardEvent) => {
    const options = [...list.current!.querySelectorAll<HTMLElement>('button')],
      index = options.indexOf(document.activeElement as HTMLElement);
    const next = {
      ArrowDown: (index + 1) % options.length,
      ArrowUp: (index - 1 + options.length) % options.length,
      Home: 0,
      End: options.length - 1,
    }[event.key];
    if (next !== undefined) options[next].focus();
    else if (event.key === 'Escape') close();
    else if (event.key === 'Tab') {
      close();
      return;
    } else if (event.key.length === 1 && /\S/.test(event.key)) {
      const key = event.key.toLowerCase();
      [...options.slice(index + 1), ...options.slice(0, index + 1)]
        .find((option) => option.textContent?.trim().toLowerCase().startsWith(key))
        ?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="menu-anchor" ref={anchor}>
      <button
        type="button"
        ref={button}
        className={triggerClass}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && !open) {
            event.preventDefault();
            setOpen(true);
          }
        }}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={`menu ${align}`}
          role="menu"
          aria-label={label}
          ref={list}
          onKeyDown={keyDown}
        >
          {items.map((item) => (
            <button
              type="button"
              key={item.label}
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.checked}
              tabIndex={-1}
              className={`menu-item ${item.danger ? 'danger' : ''}`}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {item.icon && <Icon name={item.icon} size={16} />}
              <span className={item.className}>{item.label}</span>
              {item.hint && <small>{item.hint}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
