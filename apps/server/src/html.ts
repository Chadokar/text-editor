import MarkdownIt from 'markdown-it';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { root } from './config';
import { escapeHtml, renderEditsSvg, cropPixels, safeLink, type Snapshot } from '@editor/shared';
import { assetPipelineVersion, type Assets } from './assets';

export const markdown = new MarkdownIt({
  html: false,
  linkify: false,
  breaks: false,
  typographer: false,
});
markdown.enable(['table', 'strikethrough']);
markdown.validateLink = safeLink;
const assetId = (src: string | null) => src?.match(/^\/assets\/([\w-]+)$/)?.[1];
/** Assets the document shows as images. An address that only appears in text does not count. */
export function imageIds(source: string): string[] {
  const ids = new Set<string>();
  for (const token of markdown.parse(source, {}))
    for (const child of token.children ?? []) {
      const id = child.type === 'image' && assetId(child.attrGet('src'));
      if (id) ids.add(id);
    }
  return [...ids];
}

const theme = readFileSync(join(root, 'apps/web/src/tokens.css'), 'utf8');
export const printCss = `
@page{size:A4;margin:18mm}
*{box-sizing:border-box}body{margin:0;background:var(--print-paper);color:var(--ink);font:var(--print-text)/var(--print-leading) var(--font)}
h1,h2,h3,h4,h5,h6{line-height:1.25;break-after:avoid;page-break-after:avoid;color:var(--ink);margin:var(--space-6) 0 var(--space-2)}
h1,h2,h3{font-family:var(--display);font-weight:400;letter-spacing:-.01em}
h1{font-size:var(--print-heading-1);line-height:1.15}h2{font-size:var(--print-heading-2)}h3{font-size:var(--print-heading-3);font-weight:500}h4,h5,h6{font-size:var(--print-heading-4);font-weight:600}
body>:first-child{margin-top:0}
p,pre,blockquote,li{orphans:3;widows:3}p{margin:var(--space-2) 0}strong{font-weight:600}a{color:var(--brand);text-decoration:underline;overflow-wrap:anywhere}
pre{font:var(--print-small)/var(--print-code-leading) var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;background:var(--code-bg);padding:var(--space-3);border:1px solid var(--line);border-radius:var(--radius)}
code{font-family:var(--mono);font-size:.92em;background:var(--code-bg)}pre code{font-size:inherit}blockquote{margin:var(--space-3) 0;padding-left:var(--space-4);border-left:2px solid var(--quote);color:var(--ink-soft)}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:var(--print-small);margin:var(--space-4) 0}td,th{border:1px solid var(--line);padding:var(--space-2);overflow-wrap:anywhere;text-align:left}
thead{display:table-header-group}tr{break-inside:avoid}th{background:var(--leaf-soft);font-weight:600}ul,ol{padding-left:var(--space-6)}
figure{margin:var(--space-4) auto;break-inside:avoid;page-break-inside:avoid;max-width:100%;line-height:0}
figure svg{display:block;width:100%;height:auto;overflow:hidden}hr{border:0;border-top:1px solid var(--line-strong);margin:var(--space-6) 0}
.missing{border:1px dashed var(--faint);padding:var(--space-5);line-height:1.5;color:var(--muted)}img{max-width:100%}
`;
export const renderFingerprint = createHash('sha256')
  .update(String(assetPipelineVersion))
  .update(theme)
  .update(printCss)
  .update(renderEditsSvg.toString())
  .update(cropPixels.toString())
  .update(readFileSync(join(root, 'public/fonts/stack-sans-text.ttf')))
  .update(readFileSync(join(root, 'public/fonts/newsreader.ttf')))
  .update(readFileSync(join(root, 'public/fonts/studio.ttf')))
  .update(readFileSync(join(root, 'public/fonts/mono.ttf')))
  .digest('hex');

export async function renderSnapshot(snapshot: Snapshot, assets: Assets): Promise<string> {
  const figures = new Map<string, string>();
  for (const [id, edits] of Object.entries(snapshot.assets)) {
    try {
      const asset = assets.get(id),
        crop = cropPixels(edits, asset);
      const href = await assets.dataUrl(await assets.derived(id, edits));
      const width = Math.min(657, crop.w, (816 * crop.w) / crop.h);
      figures.set(
        id,
        `<figure data-asset="${id}" style="width:${width}px">${renderEditsSvg(edits, asset, { imageHref: href, baked: true, idPrefix: id })}</figure>`,
      );
    } catch {
      figures.set(id, '<figure class="missing">Image unavailable</figure>');
    }
  }
  const tokens = markdown.parse(snapshot.markdown, {});
  const image = (src: string, alt: string) => {
    const id = assetId(src);
    return (
      (id && figures.get(id)) ||
      `<span class="missing">Image unavailable: ${escapeHtml(alt)}</span>`
    );
  };
  // Block figures must be siblings of paragraphs so Chromium can keep them together.
  const renderInline = (children: NonNullable<(typeof tokens)[number]['children']>) => {
    let html = '',
      inline: typeof children = [];
    const flush = () => {
      if (inline.length)
        html += `<p>${markdown.renderer.renderInline(inline, markdown.options, {})}</p>`;
      inline = [];
    };
    for (const child of children) {
      if (child.type === 'image') {
        flush();
        html += image(child.attrGet('src') ?? '', child.content);
      } else inline.push(child);
    }
    flush();
    return html;
  };
  let body = '';
  for (let i = 0; i < tokens.length; i++) {
    if (
      tokens[i].type === 'paragraph_open' &&
      tokens[i + 1]?.type === 'inline' &&
      tokens[i + 1].children?.some((t) => t.type === 'image')
    ) {
      body += renderInline(tokens[i + 1].children!);
      i += 2;
    } else body += markdown.renderer.render([tokens[i]], markdown.options, {});
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(snapshot.title)}</title><style>${theme}\n${printCss}</style></head><body>${body}</body></html>`;
}
