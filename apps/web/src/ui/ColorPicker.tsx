import { useRef, useState, type PointerEvent } from 'react';
import { clamp } from '@editor/shared';
import { parseHex, toHex, toHsv, type Hsv } from './color';
import { Popover } from './Popover';

const storageKey = 'recent-colors';
function readRecent(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    return Array.isArray(value)
      ? value.flatMap((item) => (typeof item === 'string' && parseHex(item)) || []).slice(0, 7)
      : [];
  } catch {
    return [];
  }
}
function remember(color: string) {
  try {
    const next = [color, ...readRecent().filter((item) => item !== color)].slice(0, 7);
    localStorage.setItem(storageKey, JSON.stringify(next));
  } catch {
    // Recent colors are a convenience, so blocked storage is fine.
  }
}

type Props = {
  value: string;
  /** Shows a color while it is being chosen; call without a color to revert. */
  onPreview: (color?: string) => void;
  onCommit: (color: string) => void;
};

function Picker({ value, onPreview, onCommit }: Props) {
  const [hsv, setHsv] = useState(() => toHsv(value));
  const [seen, setSeen] = useState(value);
  const [draft, setDraft] = useState<string>();
  const [recent] = useState(readRecent);
  const hex = toHex(hsv);
  // Follow outside changes such as undo, but keep the hue when the color is grey.
  if (value !== seen) {
    setSeen(value);
    if (value !== hex) setHsv(toHsv(value));
  }

  function preview(next: Hsv) {
    setDraft(undefined);
    setHsv(next);
    onPreview(toHex(next));
  }
  function at(event: PointerEvent<HTMLElement>): Hsv {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      h: hsv.h,
      s: clamp((event.clientX - rect.left) / rect.width),
      v: 1 - clamp((event.clientY - rect.top) / rect.height),
    };
  }
  function finishDraft() {
    const color = draft === undefined ? undefined : parseHex(draft);
    setDraft(undefined);
    if (color) onCommit(color);
    else if (draft !== undefined) onPreview();
  }

  return (
    <div className="color-picker">
      <div
        className="color-area"
        role="slider"
        tabIndex={0}
        data-autofocus
        aria-label="Saturation and brightness"
        aria-valuenow={Math.round(hsv.s * 100)}
        aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
        style={{ backgroundColor: toHex({ h: hsv.h, s: 1, v: 1 }) }}
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          preview(at(event));
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) preview(at(event));
        }}
        onPointerUp={(event) => onCommit(toHex(at(event)))}
        onPointerCancel={() => onPreview()}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.02;
          const [s, v] = {
            ArrowLeft: [-step, 0],
            ArrowRight: [step, 0],
            ArrowUp: [0, step],
            ArrowDown: [0, -step],
          }[event.key] ?? [0, 0];
          if (!s && !v) return;
          event.preventDefault();
          preview({ h: hsv.h, s: clamp(hsv.s + s), v: clamp(hsv.v + v) });
        }}
        onKeyUp={(event) => {
          if (event.key.startsWith('Arrow')) onCommit(hex);
        }}
      >
        <span
          className="color-thumb"
          style={{ left: `${hsv.s * 100}%`, top: `${100 - hsv.v * 100}%`, backgroundColor: hex }}
        />
      </div>
      <input
        type="range"
        className="color-hue"
        aria-label="Hue"
        min={0}
        max={359}
        value={Math.round(hsv.h)}
        onChange={(event) => preview({ ...hsv, h: Number(event.currentTarget.value) })}
        onPointerUp={(event) => onCommit(toHex({ ...hsv, h: Number(event.currentTarget.value) }))}
        onKeyUp={(event) => {
          if (event.key !== 'Tab') onCommit(hex);
        }}
      />
      <label className="color-hex">
        <span className="color-sample" style={{ backgroundColor: hex }} />
        Hex
        <input
          className="input"
          spellCheck={false}
          autoComplete="off"
          maxLength={7}
          value={draft ?? hex.toUpperCase()}
          aria-invalid={draft !== undefined && !parseHex(draft)}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const text = event.currentTarget.value,
              color = parseHex(text);
            if (color) preview(toHsv(color));
            setDraft(text);
          }}
          onBlur={finishDraft}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              finishDraft();
            }
          }}
        />
      </label>
      {!!recent.length && (
        <div className="color-recent" role="group" aria-label="Recent colors">
          {recent.map((color) => (
            <button
              key={color}
              type="button"
              className="swatch-button"
              aria-label={`Recent color ${color.toUpperCase()}`}
              aria-pressed={color === hex}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onCommit(color)}
            >
              <span className="swatch" style={{ backgroundColor: color }} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Custom color button. Dragging previews live and commits once, on release. */
export function ColorPicker({
  active,
  onClose,
  onCommit,
  ...props
}: Props & { active: boolean; onClose?: () => void }) {
  const chosen = useRef<string>(undefined);
  return (
    <Popover
      label="Custom color"
      className="swatch-button"
      pressed={active}
      trigger={
        <span
          className={active ? 'swatch' : 'swatch custom'}
          style={active ? { backgroundColor: props.value } : undefined}
        />
      }
      onClose={() => {
        if (chosen.current) remember(chosen.current);
        chosen.current = undefined;
        props.onPreview();
        onClose?.();
      }}
    >
      {() => (
        <Picker
          {...props}
          onCommit={(color) => {
            chosen.current = color;
            onCommit(color);
          }}
        />
      )}
    </Popover>
  );
}
