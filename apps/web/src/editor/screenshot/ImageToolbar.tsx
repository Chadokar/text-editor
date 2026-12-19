import type { KeyboardEvent } from 'react';
import type { Annotation } from '@editor/shared';
import { IconButton, toolbarKeys } from '../../ui/Button';
import { ColorPicker } from '../../ui/ColorPicker';
import type { Tool } from './interaction';

export const tools = [
  ['select', 'Select', 'V'],
  ['rect', 'Rectangle', 'R'],
  ['ellipse', 'Ellipse', 'O'],
  ['arrow', 'Arrow', 'A'],
  ['text', 'Text', 'T'],
  ['blur', 'Blur', 'B'],
  ['crop', 'Crop', 'C'],
] as const;

const palette = [
  ['Red', '--annotation'],
  ['Orange', '--annotation-orange'],
  ['Green', '--annotation-green'],
  ['Blue', '--annotation-blue'],
  ['Black', '--annotation-ink'],
  ['White', '--annotation-white'],
] as const;

export function readPalette() {
  const style = getComputedStyle(document.documentElement);
  return palette.map(([label, variable]) => ({
    label,
    value: style.getPropertyValue(variable).trim(),
  }));
}

export type Style = Required<Pick<Annotation, 'color' | 'strokeWidth' | 'fontSize' | 'strength'>>;

export function ImageToolbar({
  tool,
  choose,
  done,
  undo,
  redo,
  travel,
}: {
  tool: Tool;
  choose: (tool: Tool) => void;
  done: () => void;
  undo: boolean;
  redo: boolean;
  travel: (direction: 'undo' | 'redo') => void;
}) {
  return (
    <div className="image-toolbar" role="toolbar" aria-label="Image tools" onKeyDown={toolbarKeys}>
      {tools.map(([id, label, keys]) => (
        <IconButton
          key={id}
          className="image-tool"
          icon={id}
          label={label}
          keys={keys}
          pressed={tool === id}
          onClick={() => choose(id)}
        >
          <span>{label}</span>
        </IconButton>
      ))}
      <div className="image-history">
        <IconButton
          icon="undo"
          label="Undo image edit"
          keys="Mod+Z"
          disabled={!undo}
          onClick={() => travel('undo')}
        />
        <IconButton
          icon="redo"
          label="Redo image edit"
          keys="Mod+Shift+Z"
          disabled={!redo}
          onClick={() => travel('redo')}
        />
      </div>
      <div className="image-done">
        <button type="button" className="button primary small" onClick={done}>
          Done
        </button>
      </div>
    </div>
  );
}

function ColorOptions({
  color,
  colors,
  set,
  preview,
  onClose,
}: {
  color: string;
  colors: ReturnType<typeof readPalette>;
  set: (value: string) => void;
  preview: (value?: string) => void;
  onClose: () => void;
}) {
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? -1
        : event.key === 'ArrowRight' || event.key === 'ArrowDown'
          ? 1
          : 0;
    if (!step) return;
    const items = [...event.currentTarget.querySelectorAll('button')];
    const i = items.indexOf(event.target as HTMLButtonElement);
    if (i < 0) return;
    event.preventDefault();
    const next = (i + step + items.length) % items.length;
    items[next].focus();
    set(colors[next].value);
  }

  const index = colors.findIndex((item) => item.value === color);
  return (
    <div className="image-colors">
      <div
        className="image-swatches"
        role="radiogroup"
        aria-label="Annotation color"
        onKeyDown={navigate}
      >
        {colors.map((item, i) => (
          <button
            key={item.label}
            type="button"
            role="radio"
            aria-label={item.label}
            aria-checked={i === index}
            tabIndex={i === Math.max(index, 0) ? 0 : -1}
            className="swatch-button"
            onClick={() => set(item.value)}
          >
            <span className="swatch" style={{ backgroundColor: item.value }} />
            <span className="tooltip center" aria-hidden="true">
              {item.label}
            </span>
          </button>
        ))}
      </div>
      <ColorPicker
        active={index < 0}
        value={color}
        onPreview={preview}
        onCommit={set}
        onClose={onClose}
      />
    </div>
  );
}

const options = {
  strokeWidth: [
    ['Thin', 0.0015],
    ['Medium', 0.003],
    ['Thick', 0.006],
  ],
  fontSize: [
    ['Small', 0.016],
    ['Medium', 0.025],
    ['Large', 0.038],
    ['Extra large', 0.056],
  ],
  strength: [
    ['Light', 0.006],
    ['Medium', 0.012],
    ['Strong', 0.024],
  ],
} as const;

export function ImageOptions({
  tool,
  style,
  colors,
  selection,
  set,
  preview,
  onPickerClose,
  crop,
  dimensions,
  reset,
  apply,
  edit,
  duplicate,
  remove,
}: {
  tool: Tool;
  style: Style;
  colors: ReturnType<typeof readPalette>;
  selection?: Annotation;
  set: (style: Partial<Style>) => void;
  preview: (color?: string) => void;
  onPickerClose: () => void;
  dimensions: string;
  crop: boolean;
  reset: () => void;
  apply: () => void;
  edit: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  if (tool === 'crop')
    return (
      <div className="image-options">
        <span className="image-dimensions">{dimensions}</span>
        <button type="button" className="button small quiet" disabled={!crop} onClick={reset}>
          Reset crop
        </button>
        <button type="button" className="button small secondary" onClick={apply}>
          Apply crop
        </button>
      </div>
    );
  const type = selection?.type ?? tool;
  if (type === 'select')
    return (
      <div className="image-options muted">
        Select an annotation to move or resize it, or pick a tool to add one.
      </div>
    );
  const key = type === 'blur' ? 'strength' : type === 'text' ? 'fontSize' : 'strokeWidth';
  return (
    <div
      className="image-options"
      // Keep the caret in the annotation while its style changes.
      onMouseDown={(event) => {
        if ((event.target as Element).closest('button')) event.preventDefault();
      }}
    >
      {type !== 'blur' && (
        <ColorOptions
          color={style.color}
          colors={colors}
          set={(color) => set({ color })}
          preview={preview}
          onClose={onPickerClose}
        />
      )}
      <div
        className="image-style-buttons"
        role="group"
        aria-label={
          key === 'strokeWidth'
            ? 'Stroke width'
            : key === 'fontSize'
              ? 'Text size'
              : 'Blur strength'
        }
      >
        {options[key].map(([label, value], i) =>
          key === 'strokeWidth' ? (
            <IconButton
              key={label}
              label={`${label} stroke`}
              pressed={style[key] === value}
              onClick={() => set({ [key]: value })}
            >
              <span className={`image-stroke stroke-${i}`} aria-hidden="true" />
            </IconButton>
          ) : (
            <button
              key={label}
              type="button"
              className="button small quiet"
              aria-label={`${label} ${key === 'fontSize' ? 'text' : 'blur'}`}
              aria-pressed={style[key] === value}
              onClick={() => set({ [key]: value })}
            >
              {label}
            </button>
          ),
        )}
      </div>
      {selection ? (
        <div className="image-selection-actions">
          {type === 'text' && (
            <button type="button" className="button small quiet" onClick={edit}>
              Edit text
            </button>
          )}
          <IconButton label="Duplicate" icon="copy" keys="Mod+D" onClick={duplicate} />
          <IconButton label="Delete selection" icon="trash" className="danger" onClick={remove} />
        </div>
      ) : (
        <span className="muted image-tool-hint">
          {type === 'text' ? 'Click on the image to add text.' : 'Drag on the image to draw.'}
        </span>
      )}
    </div>
  );
}
