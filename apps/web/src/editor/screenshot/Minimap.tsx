import { useLayoutEffect, useRef, type PointerEvent } from 'react';
import { clamp, type Asset, type Edits, type Rect } from '@editor/shared';
import { ImageRender } from './EditCanvas';

export function Minimap({
  viewport,
  surface,
  view,
  height,
  imageWidth,
  edits,
  asset,
  imageHref,
  id,
  full,
}: {
  viewport: HTMLDivElement;
  surface: HTMLDivElement;
  view: Rect;
  height: number;
  imageWidth: number;
  edits: Edits;
  asset: Asset;
  imageHref: string;
  id: string;
  full: boolean;
}) {
  const content = useRef<HTMLDivElement>(null);
  const thumb = useRef<HTMLDivElement>(null);
  const offset = useRef({ x: 0, y: 0 });
  const imageHeight = (imageWidth * view.h) / view.w;
  const width = clamp((height * view.w) / view.h, 36, 96);
  const contentWidth = Math.min(width, (height * view.w) / view.h);

  useLayoutEffect(() => {
    const element = thumb.current;
    if (!element) return;
    const update = () => {
      const imageRect = surface.getBoundingClientRect(),
        portRect = viewport.getBoundingClientRect();
      const x = Math.max(0, portRect.left - imageRect.left) / imageWidth;
      const y = Math.max(0, portRect.top - imageRect.top) / imageHeight;
      element.style.left = `${x * 100}%`;
      element.style.top = `${y * 100}%`;
      element.style.width = `${Math.min(1 - x, (viewport.clientWidth - Math.max(0, imageRect.left - portRect.left)) / imageWidth) * 100}%`;
      element.style.height = `${Math.min(1 - y, (viewport.clientHeight - Math.max(0, imageRect.top - portRect.top)) / imageHeight) * 100}%`;
    };
    update();
    viewport.addEventListener('scroll', update, { passive: true });
    return () => viewport.removeEventListener('scroll', update);
  }, [viewport, surface, imageWidth, imageHeight]);

  function scroll(event: PointerEvent<HTMLDivElement>) {
    const rect = content.current!.getBoundingClientRect();
    viewport.scrollLeft +=
      surface.getBoundingClientRect().left -
      viewport.getBoundingClientRect().left +
      ((event.clientX - rect.left - offset.current.x) / rect.width) * imageWidth;
    viewport.scrollTop +=
      surface.getBoundingClientRect().top -
      viewport.getBoundingClientRect().top +
      ((event.clientY - rect.top - offset.current.y) / rect.height) * imageHeight;
  }

  return (
    <div
      className="image-minimap"
      aria-hidden="true"
      style={{ width, height }}
      onPointerDown={(event) => {
        if (event.button !== 0 || !thumb.current) return;
        event.preventDefault();
        const rect = thumb.current.getBoundingClientRect();
        offset.current =
          event.target === thumb.current
            ? { x: event.clientX - rect.left, y: event.clientY - rect.top }
            : { x: rect.width / 2, y: rect.height / 2 };
        event.currentTarget.setPointerCapture(event.pointerId);
        scroll(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) scroll(event);
      }}
    >
      <div
        className="image-map-content"
        style={{ width: contentWidth, height: (contentWidth * view.h) / view.w }}
        ref={content}
      >
        <ImageRender {...{ edits, asset, imageHref, full }} id={`map-${id}`} />
        <div ref={thumb} className="image-map-thumb" />
      </div>
    </div>
  );
}
