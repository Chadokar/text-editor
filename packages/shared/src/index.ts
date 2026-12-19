export { blockImages, blockImagesSource } from './blockImages';
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export type Annotation = Rect & {
  id: string;
  type: 'rect' | 'ellipse' | 'arrow' | 'text' | 'blur';
  z: number;
  color: string;
  strokeWidth: number;
  fill?: string;
  opacity: number;
  lines?: string[];
  fontSize?: number;
  strength?: number;
  flipX?: boolean;
  flipY?: boolean;
};
export type Edits = { version: 1; crop: Rect | null; annotations: Annotation[] };
export type Asset = Size & { id: string; mime: string; edits: Edits; edits_rev: number };
export type DocumentRecord = {
  id: string;
  title: string;
  markdown: string;
  rev: number;
  created_at: string;
  updated_at: string;
};
export type Snapshot = { title: string; markdown: string; assets: Record<string, Edits> };
export type VersionRecord = {
  id: string;
  document_id: string;
  created_at: string;
  label: string;
  markdown: string;
  asset_edits_json: string;
};
export type ExportRecord = {
  id: string;
  document_id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  error: string | null;
  attempts: number;
  created_at: string;
  title?: string;
};
export const emptyEdits = (): Edits => ({ version: 1, crop: null, annotations: [] });
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
export const cropRect = (edits: Edits): Rect => edits.crop ?? { x: 0, y: 0, w: 1, h: 1 };
export const blurSigma = (annotation: Pick<Annotation, 'strength'>, size: Size) =>
  Math.min(1000, Math.max(0.3, (annotation.strength ?? 0.01) * size.width));
export function pixels(rect: Rect, size: Size): Rect {
  return {
    x: rect.x * size.width,
    y: rect.y * size.height,
    w: rect.w * size.width,
    h: rect.h * size.height,
  };
}
export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  };
}
export function cropPixels(edits: Edits, size: Size): Rect {
  const crop = pixels(cropRect(edits), size);
  const x = Math.min(size.width - 1, Math.floor(crop.x + 1e-7)),
    y = Math.min(size.height - 1, Math.floor(crop.y + 1e-7));
  return {
    x,
    y,
    w: Math.max(1, Math.min(size.width - x, Math.round(crop.w))),
    h: Math.max(1, Math.min(size.height - y, Math.round(crop.h))),
  };
}
export function moveRect(r: Rect, dx: number, dy: number): Rect {
  return { ...r, x: clamp(r.x + dx, 0, 1 - r.w), y: clamp(r.y + dy, 0, 1 - r.h) };
}
export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
export function assetIds(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(/\/assets\/([a-zA-Z0-9_-]+)/g)].map((m) => m[1]))];
}
export function safeLink(url: string): boolean {
  if (!url || /[\s<>\\\p{Cc}]/u.test(url) || url.startsWith('//')) return false;
  const scheme = url.match(/^([a-z][a-z\d+.-]*):/i);
  return !scheme || ['http', 'https', 'mailto'].includes(scheme[1].toLowerCase());
}
const finite = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const validRect = (v: unknown): v is Rect & Record<string, unknown> =>
  object(v) &&
  finite(v.x, 0, 1) &&
  finite(v.y, 0, 1) &&
  finite(v.w, 0.00001, 1) &&
  finite(v.h, 0.00001, 1) &&
  v.x + v.w <= 1.000001 &&
  v.y + v.h <= 1.000001;
const color = (v: unknown): v is string => typeof v === 'string' && /^#[\da-f]{6}$/i.test(v);
export function validateEdits(v: unknown): v is Edits {
  if (
    !object(v) ||
    v.version !== 1 ||
    !(v.crop === null || validRect(v.crop)) ||
    !Array.isArray(v.annotations) ||
    v.annotations.length > 500
  )
    return false;
  const ids = new Set<string>();
  return v.annotations.every((a) => {
    if (
      !object(a) ||
      !validRect(a) ||
      typeof a.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,100}$/.test(a.id) ||
      ids.has(a.id) ||
      !['rect', 'ellipse', 'arrow', 'text', 'blur'].includes(String(a.type)) ||
      !finite(a.z, 0, 100000) ||
      !color(a.color) ||
      !finite(a.strokeWidth, 0.00001, 0.1) ||
      !finite(a.opacity, 0, 1) ||
      (a.fill !== undefined && !color(a.fill)) ||
      (a.flipX !== undefined && typeof a.flipX !== 'boolean') ||
      (a.flipY !== undefined && typeof a.flipY !== 'boolean')
    )
      return false;
    ids.add(a.id);
    if (
      a.type === 'text' &&
      (!Array.isArray(a.lines) ||
        a.lines.length > 100 ||
        !a.lines.every((l: unknown) => typeof l === 'string' && l.length <= 2000) ||
        !finite(a.fontSize, 0.001, 0.2))
    )
      return false;
    return a.type !== 'blur' || finite(a.strength, 0.0001, 0.1);
  });
}
/**
 * Fixes the annotation font's optical size to its size in image pixels. Browsers otherwise disagree
 * on whether zoom counts, so text would change width between the editor and the PDF.
 */
export const opticalSize = (font: number) => `'opsz' ${Number(clamp(font, 14, 32).toFixed(5))}`;
export function renderEditsSvg(
  edits: Edits,
  size: Size,
  options: { imageHref?: string; baked?: boolean; full?: boolean; idPrefix?: string } = {},
): string {
  const crop = options.full
    ? { x: 0, y: 0, w: size.width, h: size.height }
    : cropPixels(edits, size);
  const num = (n: number) => Number(n.toFixed(5));
  const base = options.imageHref
    ? `<image href="${escapeHtml(options.imageHref)}" x="${options.baked ? crop.x : 0}" y="${options.baked ? crop.y : 0}" width="${options.baked ? crop.w : size.width}" height="${options.baked ? crop.h : size.height}" preserveAspectRatio="none"/>`
    : '';
  const shapes = [...edits.annotations]
    .sort(
      (a, b) =>
        Number(b.type === 'blur') - Number(a.type === 'blur') ||
        a.z - b.z ||
        a.id.localeCompare(b.id),
    )
    .map((a) => {
      const r = pixels(a, size),
        sw = a.strokeWidth * size.width;
      const style = `data-annotation="${escapeHtml(a.id)}" stroke="${a.color}" stroke-width="${num(sw)}" fill="${a.fill ?? 'none'}" opacity="${a.opacity}"`;
      const box = `x="${num(r.x)}" y="${num(r.y)}" width="${num(r.w)}" height="${num(r.h)}"`;
      if (a.type === 'rect') return `<rect ${box} ${style}/>`;
      if (a.type === 'ellipse')
        return `<ellipse cx="${num(r.x + r.w / 2)}" cy="${num(r.y + r.h / 2)}" rx="${num(r.w / 2)}" ry="${num(r.h / 2)}" ${style}/>`;
      if (a.type === 'arrow') {
        const x1 = r.x + (a.flipX ? r.w : 0),
          y1 = r.y + (a.flipY ? r.h : 0),
          x2 = r.x + (a.flipX ? 0 : r.w),
          y2 = r.y + (a.flipY ? 0 : r.h);
        const angle = Math.atan2(y2 - y1, x2 - x1),
          len = sw * 5;
        return `<path d="M${num(x1)} ${num(y1)} L${num(x2)} ${num(y2)} M${num(x2 - len * Math.cos(angle - 0.5))} ${num(y2 - len * Math.sin(angle - 0.5))} L${num(x2)} ${num(y2)} L${num(x2 - len * Math.cos(angle + 0.5))} ${num(y2 - len * Math.sin(angle + 0.5))}" ${style} stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      if (a.type === 'text') {
        const font = (a.fontSize ?? 0.025) * size.width;
        return `<text data-annotation="${escapeHtml(a.id)}" x="${num(r.x)}" y="${num(r.y)}" fill="${a.color}" opacity="${a.opacity}" font-family="Studio,Arial,sans-serif" font-size="${num(font)}" style="font-variation-settings:${opticalSize(font)}" dominant-baseline="hanging" xml:space="preserve">${(a.lines ?? []).map((line, i) => `<tspan x="${num(r.x)}" dy="${i ? num(font * 1.2) : 0}">${escapeHtml(line)}</tspan>`).join('')}</text>`;
      }
      if (options.baked || !options.imageHref) return '';
      const id = `blur-${escapeHtml(options.idPrefix ?? '')}-${a.id}`;
      return `<defs><clipPath id="${id}-clip"><rect ${box}/></clipPath><filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${num(blurSigma(a, size))}"/></filter></defs><g data-annotation="${escapeHtml(a.id)}" clip-path="url(#${id}-clip)"><image href="${escapeHtml(options.imageHref)}" width="${size.width}" height="${size.height}" filter="url(#${id})"/></g>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[crop.x, crop.y, crop.w, crop.h].map(num).join(' ')}" width="${num(crop.w)}" height="${num(crop.h)}" role="img">${base}${shapes}</svg>`;
}
