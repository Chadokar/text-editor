import { describe, expect, it } from 'vitest';
import { arrowBox, arrowEnds, constrain, hitTest, resizeBox, resizeText } from './interaction';
import type { Annotation } from '@editor/shared';

const size = { width: 4000, height: 2000 };
const shape: Annotation = {
  id: 'a',
  type: 'rect',
  x: 0.2,
  y: 0.3,
  w: 0.2,
  h: 0.1,
  color: '#abcdef',
  strokeWidth: 0.003,
  opacity: 1,
  z: 1,
};

describe('screenshot geometry', () => {
  it('flips a side handle through its opposite edge without changing height', () => {
    const result = resizeBox(shape, { x: 0.1, y: 0.8 }, 'e', size);
    expect(result).toEqual({ x: 0.1, y: 0.3, w: 0.1, h: 0.1 });
  });

  it('constrains a square in image pixels at the image bounds', () => {
    const anchor = { x: 0.95, y: 0.6 };
    const point = constrain(anchor, { x: 0.99, y: 1 }, size, 'square');
    expect(point.x).toBeCloseTo(1);
    expect((point.x - anchor.x) * size.width).toBeCloseTo((point.y - anchor.y) * size.height);
  });

  it('snaps arrows in image pixels and preserves endpoint direction', () => {
    const start = { x: 0.6, y: 0.3 };
    const end = constrain(start, { x: 0.4, y: 0.65 }, size, 'arrow');
    const [a, b] = arrowEnds({ ...shape, ...arrowBox(start, end) });
    expect(a.x).toBeCloseTo(start.x);
    expect(a.y).toBeCloseTo(start.y);
    expect(b.x).toBeCloseTo(end.x);
    expect(b.y).toBeCloseTo(end.y);
    expect((a.x - b.x) * size.width).toBeCloseTo((b.y - a.y) * size.height);
  });

  it('uses segment distance in screen pixels and selects the highest z hit', () => {
    const arrow: Annotation = {
      ...shape,
      ...arrowBox({ x: 0.2, y: 0.3 }, { x: 0.4, y: 0.4 }),
      id: 'b',
      type: 'arrow',
      z: 2,
    };
    expect(hitTest([arrow, shape], { x: 0.3, y: 0.352 }, size, 4)).toBe(arrow);
    expect(hitTest([arrow, shape], { x: 0.38, y: 0.31 }, size, 4)).toBe(shape);
  });

  it('scales text around the opposite corner', () => {
    const next = resizeText(
      { ...shape, type: 'text', fontSize: 0.025 },
      { x: 0.1, y: 0.25 },
      'nw',
      size,
    );
    expect(next.x + next.w).toBeCloseTo(0.4);
    expect(next.y + next.h).toBeCloseTo(0.4);
    expect(next.w / next.h).toBeCloseTo(2);
    expect(next.fontSize).toBeCloseTo(0.0375);
  });
});
