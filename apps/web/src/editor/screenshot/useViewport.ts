import { useLayoutEffect, useRef, useState } from 'react';
import { clamp, type Point, type Rect } from '@editor/shared';
import type { Entry } from './Screenshot';

const steps = [25, 33, 50, 67, 100, 150, 200, 300, 400];

export function useViewport(view: Rect, entry: Entry) {
  const viewport = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(100);
  const [metrics, setMetrics] = useState({ width: 0, height: 0, surfaceWidth: 0, gutter: 0 });
  const pending = useRef<{ x: number; y: number; offset: Point }>(undefined);
  const initialized = useRef(false);

  useLayoutEffect(() => {
    const port = viewport.current,
      image = surface.current;
    if (!port || !image) return;
    const measure = () => {
      const width = port.clientWidth,
        height = port.clientHeight;
      const gutter = parseFloat(getComputedStyle(port).paddingInlineStart);
      const surfaceWidth = image.getBoundingClientRect().width;
      setMetrics((old) =>
        old.width === width &&
        old.height === height &&
        old.surfaceWidth === surfaceWidth &&
        old.gutter === gutter
          ? old
          : { width, height, surfaceWidth, gutter },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(port);
    observer.observe(image);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const port = viewport.current,
      image = surface.current;
    if (!port || !image) return;
    if (!initialized.current && metrics.surfaceWidth > 0) {
      initialized.current = true;
      const rect = port.getBoundingClientRect();
      const frame = port.closest('.image-frame')!;
      const style = getComputedStyle(frame);
      const bars =
        parseFloat(style.getPropertyValue('--topbar-height')) +
        parseFloat(style.getPropertyValue('--toolbar-height'));
      const earliest = bars + rect.top - frame.getBoundingClientRect().top;
      const below = frame.getBoundingClientRect().bottom - rect.top;
      const latest = Math.max(earliest, window.innerHeight - below - 8);
      const top = clamp(entry.top - metrics.gutter, earliest, latest);
      window.scrollBy({ top: rect.top - top, behavior: 'instant' });
      if (entry.point && entry.client) {
        const imageRect = image.getBoundingClientRect();
        port.scrollTop += entry.point.y * imageRect.height + imageRect.top - entry.client.y;
      }
      port.focus({ preventScroll: true });
    }
    const anchor = pending.current;
    if (anchor) {
      const rect = image.getBoundingClientRect();
      const portRect = port.getBoundingClientRect();
      port.scrollLeft += rect.left - portRect.left + anchor.x * rect.width - anchor.offset.x;
      port.scrollTop += rect.top - portRect.top + anchor.y * rect.height - anchor.offset.y;
      pending.current = undefined;
    }
  }, [entry, zoom, metrics.surfaceWidth, metrics.gutter]);

  function setScale(next: number, pointer?: Point) {
    const port = viewport.current,
      image = surface.current;
    if (!port || !image || next === zoom) return;
    const rect = port.getBoundingClientRect(),
      imageRect = image.getBoundingClientRect();
    const offset = pointer
      ? { x: pointer.x - rect.left, y: pointer.y - rect.top }
      : { x: port.clientWidth / 2, y: port.clientHeight / 2 };
    pending.current = {
      x: (rect.left + offset.x - imageRect.left) / imageRect.width,
      y: (rect.top + offset.y - imageRect.top) / imageRect.height,
      offset,
    };
    setZoom(next);
  }

  function step(direction: number, point?: Point) {
    const next =
      direction > 0 ? steps.find((value) => value > zoom) : steps.findLast((value) => value < zoom);
    if (next) setScale(next, point);
  }

  useLayoutEffect(() => {
    const port = viewport.current;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      step(-event.deltaY, { x: event.clientX, y: event.clientY });
    };
    port?.addEventListener('wheel', wheel, { passive: false });
    return () => port?.removeEventListener('wheel', wheel);
  });

  const units = view.w / (metrics.surfaceWidth || view.w);
  const fitHeight = (Math.min(metrics.width - 2 * metrics.gutter, view.w) * view.h) / view.w;
  return {
    viewport,
    surface,
    metrics,
    zoom,
    units,
    step,
    setScale,
    defaultHeight: fitHeight,
    fitWhole: () =>
      setScale(
        clamp(Math.floor(((metrics.height - 2 * metrics.gutter) / fitHeight) * 100), 25, 100),
      ),
  };
}
