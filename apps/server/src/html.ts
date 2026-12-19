import MarkdownIt from 'markdown-it';
import {
  escapeHtml,
  renderEditsSvg,
  pixels,
  cropRect,
  safeLink,
  type Snapshot,
} from '@editor/shared';
import type { Assets } from './assets';

export const markdown = new MarkdownIt({
  html: false,
  linkify: false,
  breaks: false,
  typographer: false,
});
markdown.enable(['table', 'strikethrough']);
markdown.validateLink = safeLink;

export const printCss = `
@font-face{font-family:Studio;src:url('/fonts/studio.ttf') format('truetype');font-weight:100 900}
@page{size:A4;margin:18mm}
*{box-sizing:border-box}body{margin:0;color:#252333;font:11px/1.65 Studio,Arial,sans-serif}
h1,h2,h3,h4,h5,h6{line-height:1.3;break-after:avoid;page-break-after:avoid;color:#252333;margin:22px 0 10px}
h1{font-size:28px}h2{font-size:21px}h3{font-size:16px}h4,h5,h6{font-size:14px}
p,pre,blockquote,li{orphans:3;widows:3}p{margin:9px 0}a{color:#7057d9;text-decoration:underline;overflow-wrap:anywhere}
pre{font:10px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#f5f4f8;padding:12px;border-radius:6px}
code{font-family:monospace;background:#f5f4f8}blockquote{margin:12px 0;padding-left:14px;border-left:3px solid #bba9f0;color:#615b72}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:10px;margin:14px 0}td,th{border:1px solid #dfdce8;padding:7px;overflow-wrap:anywhere;text-align:left}
thead{display:table-header-group}tr{break-inside:avoid}th{background:#f5f4f8}ul,ol{padding-left:24px}
figure{margin:16px auto;break-inside:avoid;page-break-inside:avoid;max-width:100%;line-height:0}
figure svg{display:block;width:100%;height:auto;overflow:hidden}hr{border:0;border-top:1px solid #dfdce8;margin:24px 0}
.missing{border:1px dashed #aaa;padding:20px;line-height:1.5;color:#777}img{max-width:100%}
`;

export async function renderSnapshot(snapshot: Snapshot, assets: Assets): Promise<string> {
  const figures = new Map<string, string>();
  for (const [id, edits] of Object.entries(snapshot.assets)) {
    try {
      const asset = assets.get(id),
        crop = pixels(cropRect(edits), asset);
      const href = await assets.dataUrl(await assets.derived(id, edits));
      const width = Math.min(657, crop.w, (816 * crop.w) / crop.h);
      figures.set(
        id,
        `<figure data-asset="${id}" style="width:${width}px">${renderEditsSvg(edits, asset, { imageHref: href, baked: true })}</figure>`,
      );
    } catch {
      figures.set(id, '<figure class="missing">Image unavailable</figure>');
    }
  }
  const tokens = markdown.parse(snapshot.markdown, {});
  const image = (src: string, alt: string) => {
    const id = src.match(/^\/assets\/([\w-]+)$/)?.[1];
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
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(snapshot.title)}</title><style>${printCss}</style></head><body>${body}</body></html>`;
}
