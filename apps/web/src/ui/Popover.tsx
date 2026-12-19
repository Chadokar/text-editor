import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { clamp } from '@editor/shared';
import { IconButton } from './Button';

const margin = 8;

/** Button with a small panel in the top layer, so scrolling containers never clip it. */
export function Popover({
  label,
  icon,
  className,
  trigger,
  pressed,
  onClose,
  children,
}: {
  label: string;
  icon?: string;
  className?: string;
  trigger?: ReactNode;
  pressed?: boolean;
  onClose?: () => void;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    panel = useRef<HTMLDivElement>(null);
  const byKeyboard = useRef(false);

  useLayoutEffect(() => {
    const element = panel.current;
    if (!open || !element) return;
    const place = () => {
      const rect = button.current!.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = element;
      const below = rect.bottom + 6;
      const fits = below + height + margin <= window.innerHeight;
      element.style.left = `${clamp(rect.left, margin, window.innerWidth - width - margin)}px`;
      element.style.top = `${fits ? below : Math.max(margin, rect.top - 6 - height)}px`;
    };
    element.showPopover();
    place();
    if (byKeyboard.current)
      element.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, [open]);

  function close() {
    const inside = panel.current?.contains(document.activeElement);
    panel.current?.hidePopover();
    setOpen(false);
    if (inside) button.current?.focus({ preventScroll: true });
    onClose?.();
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) close();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape, true);
    };
  });

  return (
    <div className="popover-anchor" ref={anchor}>
      <IconButton
        ref={button}
        label={label}
        icon={icon}
        className={className}
        pressed={pressed}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={(event) => {
          byKeyboard.current = event.detail === 0;
          if (open) close();
          else setOpen(true);
        }}
      >
        {trigger}
      </IconButton>
      {open && (
        <div
          ref={panel}
          popover="manual"
          className="popover"
          role="dialog"
          aria-label={label}
          onKeyDown={(event) => event.stopPropagation()}
        >
          {children(close)}
        </div>
      )}
    </div>
  );
}
