import {
  clamp,
  rectFromPoints,
  type Annotation,
  type Point,
  type Rect,
  type Size,
} from '@editor/shared';

export type Tool = 'select' | Annotation['type'] | 'crop';

export const handles = [
  ['nw', 0, 0],
  ['n', 0.5, 0],
  ['ne', 1, 0],
  ['e', 1, 0.5],
  ['se', 1, 1],
  ['s', 0.5, 1],
  ['sw', 0, 1],
  ['w', 0, 0.5],
] as const;

const minimum = 0.00001;

export function validBox(rect: Rect): Rect {
  const x = clamp(rect.x, 0, 1 - minimum);
  const y = clamp(rect.y, 0, 1 - minimum);
  return { x, y, w: clamp(rect.w, minimum, 1 - x), h: clamp(rect.h, minimum, 1 - y) };
}

export function contains(r: Rect, p: Point, dx = 0, dy = dx) {
  return p.x >= r.x - dx && p.x <= r.x + r.w + dx && p.y >= r.y - dy && p.y <= r.y + r.h + dy;
}

export function constrain(anchor: Point, point: Point, size: Size, mode: 'square' | 'arrow') {
  const x = (point.x - anchor.x) * size.width;
  const y = (point.y - anchor.y) * size.height;
  const angle = (Math.round(Math.atan2(y, x) / (Math.PI / 4)) * Math.PI) / 4;
  const length = mode === 'square' ? Math.max(Math.abs(x), Math.abs(y)) : Math.hypot(x, y);
  const dx = ((mode === 'square' ? (x < 0 ? -1 : 1) : Math.cos(angle)) * length) / size.width;
  const dy = ((mode === 'square' ? (y < 0 ? -1 : 1) : Math.sin(angle)) * length) / size.height;
  const scale = boundScale(anchor, dx, dy);
  return { x: clamp(anchor.x + dx * scale), y: clamp(anchor.y + dy * scale) };
}

function boundScale(anchor: Point, dx: number, dy: number) {
  return Math.min(
    1,
    dx > 0 ? (1 - anchor.x) / dx : dx < 0 ? -anchor.x / dx : 1,
    dy > 0 ? (1 - anchor.y) / dy : dy < 0 ? -anchor.y / dy : 1,
  );
}

export function resizeBox(r: Rect, point: Point, handle: string, size: Size, square = false) {
  const west = handle.includes('w'),
    east = handle.includes('e');
  const north = handle.includes('n'),
    south = handle.includes('s');
  const anchor = { x: west ? r.x + r.w : r.x, y: north ? r.y + r.h : r.y };
  if (square) {
    if ((west || east) && (north || south))
      return validBox(rectFromPoints(anchor, constrain(anchor, point, size, 'square')));
    // Side handles keep the opposing edge fixed and expand around its midpoint.
    if (west || east) {
      const center = r.y + r.h / 2;
      const length = Math.min(
        Math.abs(point.x - anchor.x) * size.width,
        2 * Math.min(center, 1 - center) * size.height,
      );
      const edge = anchor.x + (Math.sign(point.x - anchor.x) * length) / size.width;
      return validBox({
        x: Math.min(edge, anchor.x),
        y: center - length / size.height / 2,
        w: length / size.width,
        h: length / size.height,
      });
    }
    const center = r.x + r.w / 2;
    const length = Math.min(
      Math.abs(point.y - anchor.y) * size.height,
      2 * Math.min(center, 1 - center) * size.width,
    );
    const edge = anchor.y + (Math.sign(point.y - anchor.y) * length) / size.height;
    return validBox({
      x: center - length / size.width / 2,
      y: Math.min(edge, anchor.y),
      w: length / size.width,
      h: length / size.height,
    });
  }
  return validBox({
    x: west || east ? Math.min(point.x, anchor.x) : r.x,
    y: north || south ? Math.min(point.y, anchor.y) : r.y,
    w: west || east ? Math.abs(point.x - anchor.x) : r.w,
    h: north || south ? Math.abs(point.y - anchor.y) : r.h,
  });
}

export function resizeText(a: Annotation, point: Point, handle: string, size: Size) {
  const west = handle.includes('w'),
    north = handle.includes('n');
  const anchor = { x: a.x + (west ? a.w : 0), y: a.y + (north ? a.h : 0) };
  const dx = (west ? -a.w : a.w) * size.width;
  const dy = (north ? -a.h : a.h) * size.height;
  const projection =
    ((point.x - anchor.x) * size.width * dx + (point.y - anchor.y) * size.height * dy) /
    (dx * dx + dy * dy);
  const font = a.fontSize ?? 0.025;
  const scale = clamp(projection, 0.001 / font, 0.2 / font);
  const x = (dx / size.width) * scale,
    y = (dy / size.height) * scale;
  const bound = boundScale(anchor, x, y);
  return {
    ...validBox(rectFromPoints(anchor, { x: anchor.x + x * bound, y: anchor.y + y * bound })),
    fontSize: clamp(font * scale * bound, 0.001, 0.2),
  };
}

export function arrowEnds(a: Annotation): [Point, Point] {
  return [
    { x: a.x + (a.flipX ? a.w : 0), y: a.y + (a.flipY ? a.h : 0) },
    { x: a.x + (a.flipX ? 0 : a.w), y: a.y + (a.flipY ? 0 : a.h) },
  ];
}

export function arrowBox(start: Point, end: Point) {
  return {
    ...validBox(rectFromPoints(start, end)),
    flipX: end.x < start.x,
    flipY: end.y < start.y,
  };
}

export function hitTest(annotations: Annotation[], p: Point, size: Size, units: number) {
  let hit: Annotation | undefined;
  for (const a of annotations) {
    if (hit && (hit.z > a.z || (hit.z === a.z && hit.id.localeCompare(a.id) > 0))) continue;
    if (a.type !== 'arrow') {
      if (contains(a, p, (4 * units) / size.width, (4 * units) / size.height)) hit = a;
      continue;
    }
    const [start, end] = arrowEnds(a);
    const x = (p.x - start.x) * size.width,
      y = (p.y - start.y) * size.height;
    const dx = (end.x - start.x) * size.width,
      dy = (end.y - start.y) * size.height;
    const t = clamp((x * dx + y * dy) / (dx * dx + dy * dy));
    if (Math.hypot(x - dx * t, y - dy * t) <= 8 * units) hit = a;
  }
  return hit;
}
