import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  clamp,
  cropPixels,
  moveRect,
  type Annotation,
  type Edits,
  type Point,
  type Rect,
} from '@editor/shared';
import type { ImageSave } from '../../persistence';
import { ImageFooter } from './ImageFooter';
import { ImageOptions, ImageToolbar, readPalette, type Style } from './ImageToolbar';
import { imageKeys } from './imageKeys';
import { validBox, type Tool } from './interaction';
import { ImageViewport } from './ImageViewport';
import type { Entry } from './Screenshot';
import { annotationText } from './TextInput';
import { useCanvasDrag } from './useCanvasDrag';
import { useEditHistory } from './useEditHistory';
import { useViewport } from './useViewport';

type Props = {
  controller: ImageSave;
  entry: Entry;
  imageHref: string;
  id: string;
  alt: string;
  onAlt: (alt: string) => void;
  onDelete: () => void;
  onClose: (target?: Element) => void;
  onImageError: () => void;
  imageAlert: ReactNode;
  saveAlert: ReactNode;
};

const topZ = (annotations: Annotation[]) =>
  Math.min(
    100000,
    annotations.reduce((z, a) => Math.max(z, a.z + 1), 0),
  );

/** Keeps the last chosen style for the next screenshot. */
const remembered: { style?: Style } = {};

export function ImageEditor({
  controller,
  entry,
  imageHref,
  id,
  alt,
  onAlt,
  onDelete,
  onClose,
  onImageError,
  imageAlert,
  saveAlert,
}: Props) {
  const asset = controller.asset;
  const [tool, setTool] = useState<Tool>('select');
  const [selected, setSelected] = useState<string>();
  const [colors] = useState(readPalette);
  const [defaults, setDefaults] = useState<Style>(
    () =>
      remembered.style ?? {
        color: colors[0].value,
        strokeWidth: 0.003,
        fontSize: 0.025,
        strength: 0.012,
      },
  );
  const [colorPreview, setColorPreview] = useState<string>();
  const [text, setText] = useState<Annotation>();
  const activeText = useRef<Annotation>(undefined);
  const beforeText = useRef(asset.edits);
  const frame = useRef<HTMLDivElement>(null);
  const history = useEditHistory(controller);
  const full = tool === 'crop';
  const view = full
    ? { x: 0, y: 0, w: asset.width, h: asset.height }
    : cropPixels(asset.edits, asset);
  const scale = useViewport(view, entry);
  const focus = () => scale.viewport.current?.focus({ preventScroll: true });
  // Typed text is saved as it changes, but the canvas keeps showing the state it started from.
  const settled = text ? beforeText.current : asset.edits;
  const selection = settled.annotations.find((a) => a.id === selected);
  const styled = text ?? selection;
  const style = {
    color: colorPreview ?? styled?.color ?? defaults.color,
    strokeWidth: styled?.strokeWidth ?? defaults.strokeWidth,
    fontSize: styled?.fontSize ?? defaults.fontSize,
    strength: styled?.strength ?? defaults.strength,
  };

  function replace(next: Annotation, edits = controller.asset.edits) {
    return { ...edits, annotations: edits.annotations.map((a) => (a.id === next.id ? next : a)) };
  }

  function select(id?: string) {
    if (id !== selected) history.splitNudges();
    setSelected(id);
  }

  function finishShape(id: string) {
    setTool('select');
    select(id);
  }

  function makeAnnotation(rect: Rect, id: string): Annotation {
    const { color, strokeWidth, fontSize, strength } = defaults;
    return {
      ...rect,
      id,
      type: tool as Annotation['type'],
      color,
      strokeWidth,
      opacity: 1,
      z: topZ(controller.asset.edits.annotations),
      ...(tool === 'text' ? { fontSize, lines: [] } : tool === 'blur' ? { strength } : {}),
    };
  }

  function editText(annotation: Annotation) {
    activeText.current = annotation;
    beforeText.current = controller.asset.edits;
    setText(annotation);
    select(annotation.id);
  }

  function beginText(point: Point) {
    if (controller.asset.edits.annotations.length >= 500) return;
    const w = 0.04;
    const h = Math.min(1, ((defaults.fontSize * asset.width) / asset.height) * 1.2);
    editText(
      makeAnnotation(
        { x: clamp(point.x, 0, 1 - w), y: clamp(point.y, 0, 1 - h), w, h },
        crypto.randomUUID(),
      ),
    );
  }

  /** The edits with the text being typed applied to the state from before typing began. */
  function withText(current: Annotation, value: string): Edits {
    const edits = beforeText.current;
    const exists = edits.annotations.find((a) => a.id === current.id);
    if (!value.trim())
      return { ...edits, annotations: edits.annotations.filter((a) => a.id !== current.id) };
    const next = annotationText(current, value, asset);
    if (!exists) return { ...edits, annotations: [...edits.annotations, next] };
    return value === exists.lines?.join('\n') &&
      next.color === exists.color &&
      next.fontSize === exists.fontSize
      ? edits
      : replace(next, edits);
  }

  function typeText(value: string) {
    if (activeText.current) controller.change(withText(activeText.current, value));
  }

  function finishText(value: string, returnFocus = false) {
    const current = activeText.current;
    if (!current) return;
    activeText.current = undefined;
    setText(undefined);
    setTool('select');
    history.commit(withText(current, value), false, beforeText.current);
    select(value.trim() ? current.id : undefined);
    if (returnFocus) focus();
  }

  const drag = useCanvasDrag({
    asset,
    tool,
    selection,
    units: scale.units,
    focus,
    select,
    beginText,
    makeAnnotation,
    commit: history.commit,
    finishShape,
  });
  const edits = drag.preview ?? settled;
  const renderEdits = useMemo<Edits>(() => {
    if (text) return { ...edits, annotations: edits.annotations.filter((a) => a.id !== text.id) };
    if (colorPreview && selected)
      return {
        ...edits,
        annotations: edits.annotations.map((a) =>
          a.id === selected ? { ...a, color: colorPreview } : a,
        ),
      };
    return edits;
  }, [text, edits, colorPreview, selected]);

  function close(target?: Element) {
    const input = frame.current?.querySelector<HTMLTextAreaElement>('textarea');
    if (input) finishText(input.value);
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement && frame.current?.contains(focused)) focused.blur();
    onClose(target);
  }

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        !(target instanceof Element) ||
        frame.current?.contains(target) ||
        target.closest('[role="dialog"], .toasts, dialog, .menu')
      )
        return;
      close(target);
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  });

  function choose(next: Tool) {
    drag.cancel();
    setColorPreview(undefined);
    setTool(next);
    select();
    focus();
  }

  function travel(direction: 'undo' | 'redo') {
    drag.cancel();
    history.travel(direction);
    select();
  }

  function remove() {
    if (!selection) return;
    history.commit({
      ...asset.edits,
      annotations: asset.edits.annotations.filter((a) => a.id !== selected),
    });
    select();
  }

  function duplicate() {
    if (!selection || asset.edits.annotations.length >= 500) return;
    const next = {
      ...selection,
      ...moveRect(selection, 0.02, 0.02),
      id: crypto.randomUUID(),
      z: topZ(asset.edits.annotations),
    };
    history.commit({ ...asset.edits, annotations: [...asset.edits.annotations, next] });
    select(next.id);
  }

  function changeStyle(patch: Partial<Style>) {
    setColorPreview(undefined);
    const nextDefaults = { ...defaults, ...patch };
    setDefaults(nextDefaults);
    remembered.style = nextDefaults;
    if (activeText.current) {
      activeText.current = { ...activeText.current, ...patch };
      setText(activeText.current);
      typeText(frame.current?.querySelector('textarea')?.value ?? '');
      return;
    }
    if (!selection) return;
    const next = { ...selection, ...patch };
    const restyled =
      next.type === 'text' && patch.fontSize !== undefined
        ? annotationText(next, next.lines?.join('\n') ?? '', asset)
        : next;
    history.commit(replace(restyled));
  }

  function insertCentered() {
    const port = scale.viewport.current,
      image = scale.surface.current;
    if (!port || !image || asset.edits.annotations.length >= 500) return;
    const surface = image.getBoundingClientRect(),
      bounds = port.getBoundingClientRect();
    const center = (start: number, length: number, edge: number, visible: number) =>
      (Math.max(start, edge) + Math.min(start + length, edge + visible)) / 2 - start;
    const x =
      (view.x + center(surface.left, surface.width, bounds.left, port.clientWidth) * scale.units) /
      asset.width;
    const y =
      (view.y + center(surface.top, surface.height, bounds.top, port.clientHeight) * scale.units) /
      asset.height;
    if (tool === 'text') {
      beginText({ x, y });
      return;
    }
    const w = (view.w / asset.width) * 0.18,
      h = (view.h / asset.height) * 0.14;
    const rect = validBox({ x: clamp(x - w / 2, 0, 1 - w), y: clamp(y - h / 2, 0, 1 - h), w, h });
    if (full) {
      history.commit({ ...asset.edits, crop: rect });
      return;
    }
    const next = makeAnnotation(rect, crypto.randomUUID());
    history.commit({ ...asset.edits, annotations: [...asset.edits.annotations, next] });
    finishShape(next.id);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    imageKeys(event, {
      escape: () => {
        if (!drag.cancel()) close();
      },
      choose,
      travel,
      duplicate,
      remove,
      zoom: scale.step,
      fit: () => scale.setScale(100),
      insert:
        event.target === scale.viewport.current && tool !== 'select' ? insertCentered : undefined,
      nudge:
        selection &&
        ((dx, dy, repeat) => {
          if (!repeat) history.splitNudges();
          history.commit(
            replace({
              ...selection,
              ...moveRect(
                selection,
                (dx * scale.units) / asset.width,
                (dy * scale.units) / asset.height,
              ),
            }),
            true,
          );
        }),
    });
  }

  const crop = cropPixels(edits, asset);
  const status: string = controller.status;
  return (
    <div className="image-frame" ref={frame} onKeyDown={keyDown}>
      <ImageToolbar
        {...{ tool, choose, travel }}
        done={() => close()}
        undo={history.undo}
        redo={history.redo}
      />
      <ImageOptions
        {...{ tool, style, colors, selection, duplicate, remove }}
        set={changeStyle}
        preview={setColorPreview}
        onPickerClose={() =>
          frame.current?.querySelector('textarea')?.focus({ preventScroll: true })
        }
        dimensions={`${crop.w} × ${crop.h} px`}
        crop={!!edits.crop}
        reset={() => history.commit({ ...asset.edits, crop: null })}
        apply={() => choose('select')}
        edit={() => {
          if (selection) editText(selection);
        }}
      />
      <ImageViewport
        {...{
          asset,
          edits,
          renderEdits,
          view,
          scale,
          drag,
          selected,
          text: text && colorPreview ? { ...text, color: colorPreview } : text,
          full,
          id,
          imageHref,
          onImageError,
          imageAlert,
          editText,
          typeText,
          finishText,
        }}
        selecting={tool === 'select'}
      />
      <ImageFooter {...{ status, alt, onAlt, onDelete, scale }} />
      {saveAlert}
    </div>
  );
}
