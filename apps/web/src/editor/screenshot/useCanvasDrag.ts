import { useRef, useState, type PointerEvent } from 'react';
import {
  clamp,
  cropRect,
  moveRect,
  rectFromPoints,
  type Annotation,
  type Asset,
  type Edits,
  type Point,
  type Rect,
} from '@editor/shared';
import {
  arrowBox,
  arrowEnds,
  constrain,
  contains,
  hitTest,
  resizeBox,
  resizeText,
  validBox,
  type Tool,
} from './interaction';

/** Smallest crop side, in screen pixels. */
const minimumCrop = 24;

type Drag = {
  pointer: number;
  point: Point;
  client: Point;
  before: Edits;
  annotation?: Annotation;
  handle?: string;
  mode: 'draw' | 'move' | 'resize';
  id?: string;
  moved?: boolean;
  /** Last crop large enough to keep; smaller ones would hide the image. */
  crop?: Edits;
};

type Props = {
  asset: Asset;
  tool: Tool;
  selection?: Annotation;
  units: number;
  focus: () => void;
  select: (id?: string) => void;
  beginText: (point: Point) => void;
  makeAnnotation: (rect: ReturnType<typeof validBox>, id: string) => Annotation;
  commit: (next: Edits) => void;
  finishShape: (id: string) => void;
};

export function useCanvasDrag({
  asset,
  tool,
  selection,
  units,
  focus,
  select,
  beginText,
  makeAnnotation,
  commit,
  finishShape,
}: Props) {
  const drag = useRef<Drag>(undefined);
  const [preview, setPreview] = useState<Edits>();
  const [hover, setHover] = useState<string>();

  function point(event: PointerEvent<SVGSVGElement>): Point {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: clamp(p.x / asset.width), y: clamp(p.y / asset.height) };
  }

  function down(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || drag.current) return;
    const p = point(event);
    const handle = (event.target as SVGElement).dataset.handle;
    const before = asset.edits;
    event.preventDefault();
    focus();
    if (tool === 'text') {
      beginText(p);
      return;
    }
    let annotation: Annotation | undefined;
    let mode: Drag['mode'] = 'draw';
    if (tool === 'select') {
      annotation = handle ? selection : hitTest(before.annotations, p, asset, units);
      select(annotation?.id);
      if (!annotation) return;
      mode = handle ? 'resize' : 'move';
    } else if (tool === 'crop') {
      if (handle) mode = 'resize';
      else if (before.crop && contains(before.crop, p)) mode = 'move';
    } else if (before.annotations.length >= 500) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointer: event.pointerId,
      point: p,
      client: { x: event.clientX, y: event.clientY },
      before,
      annotation,
      handle,
      mode,
    };
  }

  function keepCrop(active: Drag, crop: Rect) {
    if (Math.min(crop.w * asset.width, crop.h * asset.height) >= minimumCrop * units)
      active.crop = { ...active.before, crop: validBox(crop) };
    return active.crop;
  }

  function update(event: PointerEvent<SVGSVGElement>, active: Drag, p: Point): Edits | undefined {
    const { before, handle, mode, annotation } = active;
    const dx = p.x - active.point.x,
      dy = p.y - active.point.y;
    if (!active.moved) {
      if (Math.hypot(event.clientX - active.client.x, event.clientY - active.client.y) < 3) return;
      active.moved = true;
    }
    const square =
      event.shiftKey &&
      (tool === 'rect' ||
        tool === 'ellipse' ||
        annotation?.type === 'rect' ||
        annotation?.type === 'ellipse');
    if (mode === 'draw') {
      const end =
        event.shiftKey && tool === 'arrow'
          ? constrain(active.point, p, asset, 'arrow')
          : square
            ? constrain(active.point, p, asset, 'square')
            : p;
      const rect = rectFromPoints(active.point, end);
      if (tool !== 'arrow' && Math.min(rect.w * asset.width, rect.h * asset.height) < 2 * units)
        return undefined;
      if (tool === 'crop') return keepCrop(active, validBox(rect));
      const id = active.id ?? (active.id = crypto.randomUUID());
      const box = tool === 'arrow' ? arrowBox(active.point, end) : validBox(rect);
      return { ...before, annotations: [...before.annotations, makeAnnotation(box, id)] };
    }
    const r = annotation ?? cropRect(before);
    let next;
    if (mode === 'move') next = moveRect(r, dx, dy);
    else if (annotation?.type === 'arrow') {
      const [start, end] = arrowEnds(annotation);
      const fixed = handle === 'start' ? end : start;
      const moving = handle === 'start' ? start : end;
      const target = { x: clamp(moving.x + dx), y: clamp(moving.y + dy) };
      const endpoint = event.shiftKey ? constrain(fixed, target, asset, 'arrow') : target;
      next = handle === 'start' ? arrowBox(endpoint, fixed) : arrowBox(fixed, endpoint);
    } else if (handle) {
      const x = r.x + r.w * (handle.includes('w') ? 0 : handle.includes('e') ? 1 : 0.5);
      const y = r.y + r.h * (handle.includes('n') ? 0 : handle.includes('s') ? 1 : 0.5);
      const edge = { x: clamp(x + dx), y: clamp(y + dy) };
      next =
        annotation?.type === 'text'
          ? resizeText(annotation, edge, handle, asset)
          : resizeBox(r, edge, handle, asset, square);
    } else return undefined;
    if (!annotation) return keepCrop(active, next);
    return {
      ...before,
      annotations: before.annotations.map((a) => (a.id === annotation.id ? { ...a, ...next } : a)),
    };
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const p = point(event);
    const active = drag.current;
    if (active?.pointer === event.pointerId) setPreview(update(event, active, p));
    else if (tool === 'select' && !active)
      setHover(hitTest(asset.edits.annotations, p, asset, units)?.id);
  }

  function cancel() {
    if (!drag.current) return false;
    drag.current = undefined;
    setPreview(undefined);
    return true;
  }

  function up(event: PointerEvent<SVGSVGElement>) {
    const active = drag.current;
    if (active?.pointer !== event.pointerId) return;
    const next = update(event, active, point(event));
    cancel();
    if (!next) return;
    commit(
      next.crop && next.crop.w >= 0.999 && next.crop.h >= 0.999 ? { ...next, crop: null } : next,
    );
    if (active.mode === 'draw' && active.id) finishShape(active.id);
  }

  return {
    preview,
    hover,
    cancel,
    dragging: !!preview && !!drag.current,
    handlers: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: up,
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
      onPointerLeave: () => setHover(undefined),
    },
  };
}
