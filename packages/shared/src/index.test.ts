import { describe, expect, it } from 'vitest';
import {
  cropRect,
  emptyEdits,
  moveRect,
  pixels,
  renderEditsSvg,
  safeLink,
  validateEdits,
  type Edits,
} from './index';
describe('original-coordinate geometry and shared renderer', () => {
  const edits: Edits = {
    version: 1,
    crop: { x: 0.1, y: 0.2, w: 0.5, h: 0.6 },
    annotations: [
      {
        id: 'a',
        type: 'rect',
        x: 0.2,
        y: 0.3,
        w: 0.1,
        h: 0.2,
        color: '#ff0000',
        strokeWidth: 0.002,
        z: 0,
        opacity: 1,
      },
    ],
  };
  it('keeps annotations anchored to the original after crop', () => {
    expect(pixels(cropRect(edits), { width: 4000, height: 2000 })).toEqual({
      x: 400,
      y: 400,
      w: 2000,
      h: 1200,
    });
    const svg = renderEditsSvg(edits, { width: 4000, height: 2000 });
    expect(svg).toContain('viewBox="400 400 2000 1200"');
    expect(svg).toContain('x="800" y="600" width="400" height="400"');
    expect(svg).toContain('stroke-width="8"');
  });
  it('bounds movement and validates all geometry', () => {
    expect(moveRect({ x: 0.2, y: 0.2, w: 0.3, h: 0.4 }, 2, -1)).toEqual({
      x: 0.7,
      y: 0,
      w: 0.3,
      h: 0.4,
    });
    expect(validateEdits(edits)).toBe(true);
    expect(validateEdits({ ...edits, crop: { x: 0.8, y: 0, w: 0.5, h: 1 } })).toBe(false);
    expect(
      validateEdits({ ...edits, annotations: [...edits.annotations, ...edits.annotations] }),
    ).toBe(false);
    expect(validateEdits({ ...edits, annotations: [{ ...edits.annotations[0], x: NaN }] })).toBe(
      false,
    );
  });
  it('escapes text, keeps stable output, and removes blur source when baked', () => {
    const text = {
      ...edits.annotations[0],
      type: 'text' as const,
      lines: ['<script>&"'],
      fontSize: 0.03,
    };
    const svg = renderEditsSvg({ ...edits, annotations: [text] }, { width: 100, height: 100 });
    expect(svg).toContain('&lt;script&gt;&amp;&quot;');
    expect(renderEditsSvg(emptyEdits(), { width: 10, height: 20 })).toBe(
      renderEditsSvg(emptyEdits(), { width: 10, height: 20 }),
    );
    const blur = { ...edits.annotations[0], type: 'blur' as const, strength: 0.01 };
    expect(
      renderEditsSvg(
        { ...edits, annotations: [blur] },
        { width: 100, height: 100 },
        { imageHref: '/baked', baked: true },
      ),
    ).not.toContain('feGaussianBlur');
  });
  it('rejects executable and protocol-relative links', () => {
    expect(safeLink('javascript:alert(1)')).toBe(false);
    expect(safeLink('//example.com')).toBe(false);
    expect(safeLink('https://example.com')).toBe(true);
  });
});
