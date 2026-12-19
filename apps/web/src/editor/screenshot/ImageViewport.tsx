import type { ReactNode } from 'react';
import { clamp, type Annotation, type Asset, type Edits, type Rect } from '@editor/shared';
import { EditCanvas, ImageRender } from './EditCanvas';
import { Minimap } from './Minimap';
import { TextInput } from './TextInput';
import type { useCanvasDrag } from './useCanvasDrag';
import type { useViewport } from './useViewport';

export function ImageViewport({
  asset,
  edits,
  renderEdits,
  view,
  scale,
  drag,
  selected,
  selecting,
  text,
  full,
  id,
  imageHref,
  onImageError,
  imageAlert,
  editText,
  typeText,
  finishText,
}: {
  asset: Asset;
  edits: Edits;
  renderEdits: Edits;
  view: Rect;
  scale: ReturnType<typeof useViewport>;
  drag: ReturnType<typeof useCanvasDrag>;
  selected?: string;
  selecting: boolean;
  text?: Annotation;
  full: boolean;
  id: string;
  imageHref: string;
  onImageError: () => void;
  imageAlert: ReactNode;
  editText: (a: Annotation) => void;
  typeText: (value: string) => void;
  finishText: (value: string, focus?: boolean) => void;
}) {
  const { width, height, surfaceWidth, gutter } = scale.metrics;
  const viewport = scale.viewport.current,
    surface = scale.surface.current;
  const stripWidth = clamp((height * view.w) / view.h, 36, 96);
  const availableWidth = viewport?.parentElement?.clientWidth ?? width;
  const mappedWidth = Math.min(
    availableWidth -
      stripWidth -
      2 * gutter -
      (viewport ? viewport.offsetWidth - viewport.clientWidth : 0),
    view.w,
  );
  const showMap =
    viewport &&
    surface &&
    height > 0 &&
    (((mappedWidth * scale.zoom) / 100) * view.h) / view.w > height * 1.6;

  return (
    <div className="image-viewport-wrap">
      <div
        className="image-viewport"
        ref={scale.viewport}
        tabIndex={0}
        aria-label="Image canvas"
        role="region"
      >
        <div
          className="image-surface"
          ref={scale.surface}
          style={{
            width: `min(${scale.zoom}%, ${(scale.zoom * view.w) / 100}px)`,
            aspectRatio: view.w / view.h,
          }}
        >
          <ImageRender
            edits={renderEdits}
            {...{ asset, imageHref, id, full }}
            onError={onImageError}
          />
          <EditCanvas
            {...{ asset, edits, view, selecting }}
            units={scale.units}
            crop={full}
            selection={!text ? edits.annotations.find((a) => a.id === selected) : undefined}
            hovered={edits.annotations.find((a) => a.id === drag.hover)}
            dragging={drag.dragging}
            handlers={{
              ...drag.handlers,
              onPointerDown: text
                ? (event) => {
                    event.preventDefault();
                    viewport?.focus({ preventScroll: true });
                  }
                : drag.handlers.onPointerDown,
            }}
            onEditText={editText}
          />
          {text && (
            <TextInput
              key={text.id}
              annotation={text}
              size={asset}
              view={view}
              units={scale.units}
              type={typeText}
              finish={finishText}
            />
          )}
          {imageAlert}
        </div>
      </div>
      {showMap && (
        <Minimap
          {...{ viewport, surface, height, view, asset, imageHref, id, full }}
          imageWidth={surfaceWidth}
          edits={renderEdits}
        />
      )}
    </div>
  );
}
