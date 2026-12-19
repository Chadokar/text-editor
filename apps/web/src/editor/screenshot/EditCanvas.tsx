import { memo } from 'react';
import {
  cropRect,
  pixels,
  renderEditsSvg,
  type Annotation,
  type Asset,
  type Edits,
  type Rect,
} from '@editor/shared';
import { arrowEnds, handles } from './interaction';
import type { useCanvasDrag } from './useCanvasDrag';

export const ImageRender = memo(function ImageRender({
  edits,
  asset,
  imageHref,
  id,
  full,
  onError,
}: {
  edits: Edits;
  asset: Asset;
  imageHref: string;
  id: string;
  full: boolean;
  onError?: () => void;
}) {
  return (
    <div
      className="screenshot-render"
      aria-hidden="true"
      onErrorCapture={onError}
      dangerouslySetInnerHTML={{
        __html: renderEditsSvg(edits, asset, { imageHref, idPrefix: id, full }),
      }}
    />
  );
});

function Outline({
  box,
  shape,
  asset,
  units,
  interactive,
}: {
  box: Rect;
  shape?: Annotation;
  asset: Asset;
  units: number;
  interactive: boolean;
}) {
  // Sits just outside the shape so its own color stays visible while selected.
  const pad = shape
    ? shape.type === 'blur'
      ? 2 * units
      : (shape.strokeWidth * asset.width) / 2 + 3 * units
    : 0;
  const inner = pixels(box, asset);
  const x = inner.x - pad,
    y = inner.y - pad,
    w = inner.w + 2 * pad,
    h = inner.h + 2 * pad;
  const endpoints = shape?.type === 'arrow' ? arrowEnds(shape) : undefined;
  const outline = endpoints ? (
    <line
      x1={endpoints[0].x * asset.width}
      y1={endpoints[0].y * asset.height}
      x2={endpoints[1].x * asset.width}
      y2={endpoints[1].y * asset.height}
    />
  ) : (
    <rect x={x} y={y} width={w} height={h} />
  );
  const points = endpoints
    ? endpoints.map((p, i) => ({
        handle: i ? 'end' : 'start',
        x: p.x * asset.width,
        y: p.y * asset.height,
        cursor: 'crosshair',
      }))
    : handles
        .filter(([handle]) => shape?.type !== 'text' || handle.length === 2)
        .map(([handle, dx, dy]) => ({
          handle,
          x: x + w * dx,
          y: y + h * dy,
          cursor: `${handle}-resize`,
        }));
  return (
    <g className={interactive ? 'image-selection' : 'image-hover'}>
      <g className="image-outline-halo" strokeWidth={3.5 * units}>
        {outline}
      </g>
      <g className="image-outline" strokeWidth={1.5 * units}>
        {outline}
      </g>
      {interactive &&
        points.map((p) => (
          <g key={p.handle} transform={`translate(${p.x} ${p.y})`}>
            {endpoints ? (
              <circle className="image-handle" r={4.5 * units} strokeWidth={units} />
            ) : (
              <rect
                className="image-handle"
                x={-4.5 * units}
                y={-4.5 * units}
                width={9 * units}
                height={9 * units}
                strokeWidth={units}
              />
            )}
            <rect
              className="image-handle-hit"
              data-handle={p.handle}
              style={{ cursor: p.cursor }}
              x={-11 * units}
              y={-11 * units}
              width={22 * units}
              height={22 * units}
            />
          </g>
        ))}
    </g>
  );
}

export function EditCanvas({
  asset,
  edits,
  view,
  units,
  crop,
  selection,
  hovered,
  dragging,
  handlers,
  onEditText,
  selecting,
}: {
  asset: Asset;
  edits: Edits;
  view: Rect;
  units: number;
  crop: boolean;
  selection?: Annotation;
  hovered?: Annotation;
  dragging: boolean;
  selecting: boolean;
  handlers: ReturnType<typeof useCanvasDrag>['handlers'];
  onEditText: (annotation: Annotation) => void;
}) {
  const area = crop ? cropRect(edits) : undefined;
  const r = area && pixels(area, asset);
  return (
    <svg
      className="image-overlay"
      aria-hidden="true"
      viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      style={{ cursor: selecting ? (hovered || dragging ? 'move' : 'default') : 'crosshair' }}
      {...handlers}
      onDoubleClick={(event) => {
        event.stopPropagation();
        if (selecting && selection?.type === 'text') onEditText(selection);
      }}
    >
      <rect x={view.x} y={view.y} width={view.w} height={view.h} fill="transparent" />
      {r && (
        <>
          <path
            className="crop-mask"
            fillRule="evenodd"
            d={`M0 0H${asset.width}V${asset.height}H0Z M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z`}
          />
          {dragging && (
            <path
              className="image-crop-grid"
              strokeWidth={units}
              d={[1 / 3, 2 / 3]
                .map((f) => `M${r.x + r.w * f} ${r.y}v${r.h} M${r.x} ${r.y + r.h * f}h${r.w}`)
                .join(' ')}
            />
          )}
        </>
      )}
      {selecting && hovered && hovered.id !== selection?.id && !dragging && (
        <Outline box={hovered} shape={hovered} asset={asset} units={units} interactive={false} />
      )}
      {area ? (
        <Outline box={area} asset={asset} units={units} interactive />
      ) : (
        selection && (
          <Outline box={selection} shape={selection} asset={asset} units={units} interactive />
        )
      )}
    </svg>
  );
}
