import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  clamp,
  cropRect,
  cropPixels,
  moveRect,
  pixels,
  rectFromPoints,
  renderEditsSvg,
  type Annotation,
  type Asset,
  type Edits,
  type Point,
  type Rect,
} from '@editor/shared';
import { api, json, message } from '../api';
import { cacheImage, imageSave, type ImageSave } from '../persistence';
import { Icon } from '../icons';

type Tool = 'select' | Annotation['type'] | 'crop';
type Drag = {
  point: Point;
  before: Edits;
  rect: Rect;
  mode: 'draw' | 'move' | 'resize';
  handle?: string;
  id?: string;
};
const tools: { id: Tool; label: string }[] = [
  { id: 'select', label: 'Select' },
  { id: 'rect', label: 'Rectangle' },
  { id: 'ellipse', label: 'Ellipse' },
  { id: 'arrow', label: 'Arrow' },
  { id: 'text', label: 'Text' },
  { id: 'blur', label: 'Blur' },
  { id: 'crop', label: 'Crop' },
];
const same = (a: Edits, b: Edits) => JSON.stringify(a) === JSON.stringify(b);
const inside = (point: Point, r: Rect) =>
  point.x >= r.x && point.y >= r.y && point.x <= r.x + r.w && point.y <= r.y + r.h;
const box = (r: Rect) => ({ x: r.x, y: r.y, w: r.w, h: r.h });
function resize(r: Rect, p: Point, handle: string): Rect {
  return rectFromPoints(
    { x: handle.includes('w') ? r.x + r.w : r.x, y: handle.includes('n') ? r.y + r.h : r.y },
    p,
  );
}

export function Screenshot({
  assetId,
  alt,
  readOnly = false,
  versionEdits,
  onDelete,
  onClone,
  onChange,
  onExit,
}: {
  assetId: string;
  alt: string;
  readOnly?: boolean;
  versionEdits?: Edits;
  onDelete: () => void;
  onClone: (asset: Asset) => void;
  onChange: () => void;
  onExit: () => void;
}) {
  const [controller, setController] = useState<ImageSave | undefined>(() => imageSave(assetId));
  const [, refresh] = useState(0);
  const [loading, setLoading] = useState(!controller);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [tool, setTool] = useState<Tool>('select');
  const [color, setColor] = useState(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--annotation').trim(),
  );
  const [stroke, setStroke] = useState(0.003);
  const [selected, setSelected] = useState<string>();
  const [preview, setPreview] = useState<Edits>();
  const [zoom, setZoom] = useState(100);
  const [visible, setVisible] = useState(readOnly);
  const [imageError, setImageError] = useState(false),
    [imageAttempt, setImageAttempt] = useState(0);
  const [textEdit, setTextEdit] = useState<{ id: string; value: string; before: Edits }>();
  const [undo, setUndo] = useState<Edits[]>([]),
    [redo, setRedo] = useState<Edits[]>([]);
  const host = useRef<HTMLDivElement>(null),
    overlay = useRef<SVGSVGElement>(null),
    drag = useRef<Drag>(undefined);
  useEffect(() => {
    let alive = true;
    const existing = imageSave(assetId);
    setController(existing);
    setLoading(!existing);
    if (!existing && assetId)
      void api<Asset>(`/api/assets/${assetId}`)
        .then((asset) => {
          if (alive) setController(cacheImage(asset));
        })
        .catch((e) => {
          if (alive) setError(message(e));
        })
        .finally(() => {
          if (alive) setLoading(false);
        });
    return () => {
      alive = false;
    };
  }, [assetId]);
  useEffect(() => controller?.subscribe(() => refresh((n) => n + 1)), [controller]);
  const asset = controller?.asset;
  useEffect(() => {
    if (!host.current || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '600px' },
    );
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [asset?.id, visible]);
  const edits = preview ?? versionEdits ?? asset?.edits;
  const commit = (next: Edits, before = asset?.edits) => {
    if (!controller || !before || same(next, before)) {
      setPreview(undefined);
      return;
    }
    setUndo((stack) => [...stack.slice(-99), structuredClone(before)]);
    setRedo([]);
    controller.change(next);
    setPreview(undefined);
    onChange();
  };
  const close = () => {
    if (textEdit) finishText();
    setEditing(false);
    setSelected(undefined);
    setPreview(undefined);
    void controller?.flush().catch((e) => setError(message(e)));
    onExit();
  };
  useEffect(() => {
    if (!editing) return;
    const outside = (event: PointerEvent) => {
      if (!host.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  });
  const history = (direction: 'undo' | 'redo') => {
    if (!asset || !controller) return;
    const stack = direction === 'undo' ? undo : redo,
      value = stack.at(-1);
    if (!value) return;
    if (direction === 'undo') {
      setUndo(stack.slice(0, -1));
      setRedo([...redo, asset.edits]);
    } else {
      setRedo(stack.slice(0, -1));
      setUndo([...undo, asset.edits]);
    }
    controller.change(value);
    setPreview(undefined);
    setSelected(undefined);
    onChange();
  };
  function finishText() {
    if (!textEdit || !asset) return;
    const next = {
      ...asset.edits,
      annotations: asset.edits.annotations
        .filter((a) => a.id !== textEdit.id || textEdit.value.trim())
        .map((a) => (a.id === textEdit.id ? { ...a, lines: textEdit.value.split('\n') } : a)),
    };
    commit(next, textEdit.before);
    setTextEdit(undefined);
  }
  const point = (event: ReactPointerEvent): Point => {
    if (!asset || !overlay.current) return { x: 0, y: 0 };
    const matrix = overlay.current.getScreenCTM();
    if (!matrix) return { x: 0, y: 0 };
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: clamp(p.x / asset.width), y: clamp(p.y / asset.height) };
  };
  const pointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!asset || !edits || event.button !== 0 || textEdit) return;
    event.preventDefault();
    event.stopPropagation();
    host.current?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = point(event),
      handle = (event.target as SVGElement).dataset.handle;
    const hit = [...edits.annotations].sort((a, b) => b.z - a.z).find((a) => inside(p, a));
    if (tool === 'text') {
      const before = structuredClone(asset.edits),
        id = crypto.randomUUID();
      const annotation: Annotation = {
        id,
        type: 'text',
        x: Math.min(0.95, p.x),
        y: Math.min(0.98, p.y),
        w: 0.04,
        h: 0.02,
        color,
        strokeWidth: stroke,
        fontSize: 0.025,
        lines: [''],
        opacity: 1,
        z: edits.annotations.length,
      };
      controller!.change({ ...edits, annotations: [...edits.annotations, annotation] });
      setSelected(id);
      setTextEdit({ id, value: '', before });
      return;
    }
    let r: Rect = { ...p, w: 0.0001, h: 0.0001 },
      mode: Drag['mode'] = 'draw',
      id: string | undefined;
    if (tool === 'select') {
      const chosen = handle ? edits.annotations.find((a) => a.id === selected) : hit;
      setSelected(chosen?.id);
      if (!chosen) return;
      r = box(chosen);
      id = chosen.id;
      mode = handle ? 'resize' : 'move';
    } else if (tool === 'crop') {
      if (handle) {
        r = cropRect(edits);
        mode = 'resize';
      } else if (edits.crop && inside(p, edits.crop)) {
        r = edits.crop;
        mode = 'move';
      }
    }
    drag.current = { point: p, before: structuredClone(asset.edits), rect: r, mode, handle, id };
  };
  const pointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current || !asset) return;
    const p = point(event),
      before = current.before;
    let r =
      current.mode === 'move'
        ? moveRect(current.rect, p.x - current.point.x, p.y - current.point.y)
        : current.mode === 'resize'
          ? resize(current.rect, p, current.handle!)
          : rectFromPoints(current.point, p);
    r = {
      x: clamp(r.x, 0, 0.99998),
      y: clamp(r.y, 0, 0.99998),
      w: Math.max(0.00001, Math.min(r.w, 1 - r.x)),
      h: Math.max(0.00001, Math.min(r.h, 1 - r.y)),
    };
    if (tool === 'crop') {
      setPreview({ ...before, crop: r });
      return;
    }
    if (tool === 'select') {
      setPreview({
        ...before,
        annotations: before.annotations.map((a) =>
          a.id === current.id
            ? {
                ...a,
                ...r,
                ...(a.type === 'text' && current.mode === 'resize'
                  ? { fontSize: clamp(((a.fontSize ?? 0.025) * r.w) / current.rect.w, 0.001, 0.2) }
                  : {}),
              }
            : a,
        ),
      });
      return;
    }
    const id = current.id ?? (current.id = crypto.randomUUID());
    const annotation: Annotation = {
      ...r,
      id,
      type: tool as Annotation['type'],
      color,
      strokeWidth: stroke,
      opacity: 1,
      strength: 0.012,
      z: before.annotations.reduce((z, a) => Math.max(z, a.z + 1), 0),
      flipX: p.x < current.point.x,
      flipY: p.y < current.point.y,
    };
    setPreview({ ...before, annotations: [...before.annotations, annotation] });
    setSelected(id);
  };
  const pointerUp = () => {
    if (!drag.current) return;
    const drawn = preview?.annotations.find((annotation) => annotation.id === drag.current?.id);
    const valid =
      drag.current.mode !== 'draw' ||
      (tool === 'crop'
        ? preview?.crop && preview.crop.w > 0.001 && preview.crop.h > 0.001
        : drawn &&
          (drawn.type === 'arrow'
            ? Math.max(drawn.w, drawn.h) > 0.001
            : drawn.w > 0.001 && drawn.h > 0.001));
    if (preview && valid) commit(preview, drag.current.before);
    else setPreview(undefined);
    drag.current = undefined;
  };
  const remove = () => {
    if (asset && selected) {
      commit({
        ...asset.edits,
        annotations: asset.edits.annotations.filter((a) => a.id !== selected),
      });
      setSelected(undefined);
    }
  };
  const changeStyle = (style: Partial<Annotation>) => {
    if (asset && selected)
      commit({
        ...asset.edits,
        annotations: asset.edits.annotations.map((a) =>
          a.id === selected ? { ...a, ...style } : a,
        ),
      });
  };
  const editText = () => {
    const annotation = asset?.edits.annotations.find((a) => a.id === selected && a.type === 'text');
    if (annotation && asset)
      setTextEdit({
        id: annotation.id,
        value: annotation.lines?.join('\n') ?? '',
        before: structuredClone(asset.edits),
      });
  };
  const saveCopy = async () => {
    if (!asset) return;
    try {
      const clone = await api<Asset>(`/api/assets/${asset.id}/clone`, json('POST'));
      const saved = await api<Asset>(
        `/api/assets/${clone.id}/edits`,
        json('PUT', { edits_rev: clone.edits_rev, edits: asset.edits }),
      );
      cacheImage(saved);
      onClone(saved);
    } catch (e) {
      setError(message(e));
    }
  };
  if (!asset || !edits)
    return (
      <div className="image-placeholder" role="status">
        <Icon name="image" size={28} />
        <span>{loading ? 'Loading image…' : alt || 'Image unavailable'}</span>
        {error && <small>{error}</small>}
        {!readOnly && (
          <button className="button small" onClick={onDelete}>
            Remove image
          </button>
        )}
      </div>
    );
  const full = editing && tool === 'crop',
    view = full ? { x: 0, y: 0, w: asset.width, h: asset.height } : cropPixels(edits, asset),
    crop = {
      x: view.x / asset.width,
      y: view.y / asset.height,
      w: view.w / asset.width,
      h: view.h / asset.height,
    };
  const selection =
    tool === 'crop' ? cropRect(edits) : edits.annotations.find((a) => a.id === selected);
  const selectionPx = selection ? pixels(selection, asset) : undefined;
  const textAnnotation = textEdit && edits.annotations.find((a) => a.id === textEdit.id);
  const handleSize = view.w * 0.012;
  const contentWidth = Math.min(asset.width * crop.w, 10000);
  return (
    <div
      className={`screenshot ${editing ? 'is-editing' : ''}`}
      ref={host}
      tabIndex={editing ? 0 : -1}
      aria-label="Screenshot editor"
      onKeyDown={(event) => {
        if (!editing) return;
        event.stopPropagation();
        if ((event.target as HTMLElement).matches('textarea,input,select')) {
          if (event.key === 'Escape') {
            event.preventDefault();
            finishText();
            host.current?.focus();
          }
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          close();
        }
        if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault();
          remove();
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
          event.preventDefault();
          history(event.shiftKey ? 'redo' : 'undo');
        }
      }}
    >
      {editing && (
        <div className="image-toolbar" role="toolbar" aria-label="Image tools">
          <div className="tool-group">
            {tools.map((item) => (
              <button
                key={item.id}
                className={`icon-button ${tool === item.id ? 'active' : ''}`}
                title={item.label}
                aria-label={item.label}
                aria-pressed={tool === item.id}
                onClick={() => {
                  if (textEdit) finishText();
                  setTool(item.id);
                  setSelected(undefined);
                }}
              >
                <Icon name={item.id} />
              </button>
            ))}
          </div>
          <div className="tool-group">
            <label className="color-picker" title="Annotation color">
              <span className="sr-only">Annotation color</span>
              <input
                type="color"
                value={color}
                onChange={(event) => {
                  setColor(event.target.value);
                  changeStyle({ color: event.target.value });
                }}
              />
            </label>
            <select
              aria-label="Stroke width"
              value={stroke}
              onChange={(event) => {
                const value = Number(event.target.value);
                setStroke(value);
                changeStyle({ strokeWidth: value });
              }}
            >
              <option value={0.0015}>Thin</option>
              <option value={0.003}>Medium</option>
              <option value={0.006}>Thick</option>
            </select>
          </div>
          <div className="tool-group">
            <button
              className="icon-button"
              title="Undo image edit"
              aria-label="Undo image edit"
              disabled={!undo.length}
              onClick={() => history('undo')}
            >
              <Icon name="undo" />
            </button>
            <button
              className="icon-button"
              title="Redo image edit"
              aria-label="Redo image edit"
              disabled={!redo.length}
              onClick={() => history('redo')}
            >
              <Icon name="redo" />
            </button>
          </div>
          <button className="button primary small" onClick={close}>
            <Icon name="check" size={15} />
            Done
          </button>
        </div>
      )}
      <div
        className="image-viewport"
        style={
          editing ? { maxHeight: 'var(--image-viewport-height)', overflow: 'auto' } : undefined
        }
      >
        <div
          className="image-surface"
          style={{
            width: editing ? `${zoom}%` : '100%',
            maxWidth: editing ? undefined : contentWidth,
            aspectRatio: `${view.w} / ${view.h}`,
            cursor: editing
              ? tool === 'select'
                ? 'default'
                : 'crosshair'
              : readOnly
                ? 'default'
                : 'pointer',
          }}
        >
          <div
            className="screenshot-render"
            onErrorCapture={() => setImageError(true)}
            role={!editing && !readOnly ? 'button' : 'img'}
            tabIndex={!editing && !readOnly ? 0 : undefined}
            aria-label={
              !editing && !readOnly ? `Edit image: ${alt || 'screenshot'}` : alt || 'Screenshot'
            }
            onClick={() => {
              if (!readOnly && !editing) {
                setEditing(true);
                setUndo([]);
                setRedo([]);
                setTimeout(() => host.current?.focus({ preventScroll: true }), 0);
              }
            }}
            onKeyDown={(event) => {
              if (!readOnly && !editing && ['Enter', ' '].includes(event.key)) {
                event.preventDefault();
                setEditing(true);
              }
            }}
            dangerouslySetInnerHTML={{
              __html: visible
                ? renderEditsSvg(edits, asset, {
                    imageHref: `/assets/${assetId}?preview=${imageAttempt}`,
                    full,
                    idPrefix: `${assetId}-${readOnly ? 'version' : 'live'}`,
                  })
                : '',
            }}
          />
          {imageError && (
            <div className="image-load-error" role="alert">
              <Icon name="image" size={24} />
              <span>This image could not be loaded.</span>
              <button
                className="button small"
                onClick={() => {
                  setImageError(false);
                  setImageAttempt((value) => value + 1);
                }}
              >
                Retry image
              </button>
            </div>
          )}
          {editing && (
            <svg
              className="image-overlay"
              ref={overlay}
              viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
              onPointerDown={pointerDown}
              onPointerMove={pointerMove}
              onPointerUp={pointerUp}
              onPointerCancel={() => {
                drag.current = undefined;
                setPreview(undefined);
              }}
              onDoubleClick={editText}
              aria-label="Draw annotations"
            >
              <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="transparent" />
              {tool === 'crop' && selectionPx && (
                <path
                  d={`M0 0H${asset.width}V${asset.height}H0Z M${selectionPx.x} ${selectionPx.y}h${selectionPx.w}v${selectionPx.h}h-${selectionPx.w}Z`}
                  fillRule="evenodd"
                  className="crop-mask"
                />
              )}
              {selectionPx && (
                <g className="selection-handles">
                  <rect
                    x={selectionPx.x}
                    y={selectionPx.y}
                    width={selectionPx.w}
                    height={selectionPx.h}
                    fill="none"
                    strokeWidth={view.w * 0.002}
                  />
                  {(['nw', 'ne', 'sw', 'se'] as const).map((handle) => (
                    <rect
                      key={handle}
                      data-handle={handle}
                      x={
                        selectionPx.x + (handle.includes('e') ? selectionPx.w : 0) - handleSize / 2
                      }
                      y={
                        selectionPx.y + (handle.includes('s') ? selectionPx.h : 0) - handleSize / 2
                      }
                      width={handleSize}
                      height={handleSize}
                      strokeWidth={view.w * 0.002}
                      style={{ cursor: `${handle}-resize` }}
                    />
                  ))}
                </g>
              )}
            </svg>
          )}
          {editing && textEdit && textAnnotation && (
            <textarea
              className="annotation-text-input"
              aria-label="Annotation text"
              autoFocus
              value={textEdit.value}
              style={{
                left: `${((textAnnotation.x - crop.x) / crop.w) * 100}%`,
                top: `${((textAnnotation.y - crop.y) / crop.h) * 100}%`,
                color: textAnnotation.color,
              }}
              onChange={(event) => {
                const value = event.target.value;
                setTextEdit({ ...textEdit, value });
                controller.change({
                  ...asset.edits,
                  annotations: asset.edits.annotations.map((annotation) =>
                    annotation.id === textEdit.id
                      ? {
                          ...annotation,
                          lines: value.split('\n'),
                          w: Math.max(
                            0.01,
                            Math.min(
                              1 - annotation.x,
                              Math.max(...value.split('\n').map((line) => line.length), 1) *
                                (annotation.fontSize ?? 0.025) *
                                0.6,
                            ),
                          ),
                          h: Math.max(
                            0.01,
                            Math.min(
                              1 - annotation.y,
                              ((value.split('\n').length *
                                (annotation.fontSize ?? 0.025) *
                                asset.width) /
                                asset.height) *
                                1.2,
                            ),
                          ),
                        }
                      : annotation,
                  ),
                });
                onChange();
              }}
              onBlur={finishText}
              onKeyDown={(event) => {
                event.stopPropagation();
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                  finishText();
                  host.current?.focus();
                }
              }}
            />
          )}
        </div>
      </div>
      {editing ? (
        <div className="image-footer">
          <span className="muted">
            {tool === 'select'
              ? 'Select an annotation to move or resize it'
              : tool === 'crop'
                ? 'Drag a crop area. Your original stays intact.'
                : tool === 'text'
                  ? 'Click to add text · Ctrl+Enter to finish'
                  : `Drag to draw ${tool === 'blur' ? 'a blur region' : `an ${tool === 'rect' ? 'rectangle' : tool}`}`}
          </span>
          <div className="inline-actions">
            {selected && (
              <>
                <button className="text-button" onClick={remove}>
                  Delete selection
                </button>
                {edits.annotations.find((a) => a.id === selected)?.type === 'text' && (
                  <button className="text-button" onClick={editText}>
                    Edit text
                  </button>
                )}
              </>
            )}
            <button
              className="icon-button"
              title="Reset crop"
              aria-label="Reset crop"
              disabled={!edits.crop}
              onClick={() => commit({ ...edits, crop: null })}
            >
              <Icon name="crop" size={16} />
            </button>
            <select
              aria-label="Image zoom"
              value={zoom}
              onChange={(event) => setZoom(Number(event.target.value))}
            >
              {[50, 75, 100, 150, 200].map((value) => (
                <option key={value} value={value}>
                  {value === 100 ? 'Fit width' : `${value}%`}
                </option>
              ))}
            </select>
            <button
              className="icon-button danger"
              title="Delete image"
              aria-label="Delete image"
              onClick={onDelete}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
        </div>
      ) : (
        !readOnly && (
          <div className="image-caption">
            <span>
              <Icon name="image" size={13} />
              {alt || 'Screenshot'}
            </span>
            <span>Click to edit image</span>
          </div>
        )
      )}
      {(error || controller.error) && (
        <div className="inline-error" role="alert">
          <span>{error || controller.error}</span>
          {controller.status === 'Conflict' ? (
            <button className="text-button" onClick={() => void saveCopy()}>
              Save independent copy
            </button>
          ) : (
            <button
              className="text-button"
              onClick={() => {
                setError('');
                void controller.flush().catch((e) => setError(message(e)));
              }}
            >
              Retry save
            </button>
          )}
        </div>
      )}
      {editing && (
        <div className="image-save-status" aria-live="polite">
          {controller.status === 'Saved'
            ? 'All image edits saved'
            : controller.status === 'Saving'
              ? 'Saving image edits…'
              : controller.status}
        </div>
      )}
    </div>
  );
}
