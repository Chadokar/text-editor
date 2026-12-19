import type MarkdownIt from 'markdown-it';
import type StateCore from 'markdown-it/lib/rules_core/state_core.mjs';
import type Token from 'markdown-it/lib/token.mjs';

const hasText = (tokens: Token[]) => tokens.some((token) => token.nesting === 0);

/** Removes images from a line of text without leaving doubled or trailing spaces. */
function withoutImages(children: Token[]) {
  const kept: Token[] = [];
  let spaced = true;
  for (const child of children) {
    if (child.type === 'image') continue;
    if (child.type === 'text') {
      if (spaced) child.content = child.content.trimStart();
      if (!child.content) continue;
      spaced = /\s$/.test(child.content);
    } else if (child.nesting === 0) spaced = false;
    kept.push(child);
  }
  const last = kept.findLast((child) => child.nesting === 0);
  if (last?.type === 'text') last.content = last.content.trimEnd();
  return kept;
}

function liftImages(state: StateCore) {
  const result: Token[] = [];
  let lifted: Token[] = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const token = state.tokens[i],
      inline = state.tokens[i + 1];
    if (token.type === 'inline' && token.children?.some((child) => child.type === 'image')) {
      lifted.push(...token.children.filter((child) => child.type === 'image'));
      token.children = withoutImages(token.children);
    }
    if (
      token.type !== 'paragraph_open' ||
      inline?.type !== 'inline' ||
      !inline.children?.some((child) => child.type === 'image')
    ) {
      result.push(token);
      if (lifted.length && (token.type === 'heading_close' || token.type === 'table_close')) {
        // A heading that only held images has nothing left to show.
        if (token.type === 'heading_close' && !hasText(result.at(-2)!.children!))
          result.length -= 3;
        result.push(...lifted);
        lifted = [];
      }
      continue;
    }
    let children: Token[] = [];
    const marks: Token[] = [];
    const flush = () => {
      const first = children.find((child) => child.nesting === 0),
        last = children.findLast((child) => child.nesting === 0);
      if (first?.type === 'text') first.content = first.content.trimStart();
      if (last?.type === 'text') last.content = last.content.trimEnd();
      children = children.filter((child) => child.type !== 'text' || child.content);
      if (hasText(children)) {
        const content = new state.Token('inline', '', 0);
        content.children = children;
        result.push(
          new state.Token('paragraph_open', 'p', 1),
          content,
          new state.Token('paragraph_close', 'p', -1),
        );
      }
      children = [];
    };
    for (const child of inline.children) {
      if (child.type === 'image') {
        for (const mark of [...marks].reverse())
          children.push(new state.Token(mark.type.replace(/_open$/, '_close'), mark.tag, -1));
        flush();
        result.push(child);
        children = [...marks];
      } else {
        if (child.nesting === 1) marks.push(child);
        else if (child.nesting === -1) marks.pop();
        children.push(child);
      }
    }
    flush();
    i += 2;
  }
  state.tokens = result;
}

/**
 * Turns every image into its own block, in the editor and the PDF alike. Paragraphs split around
 * their images; headings and tables keep their text and are followed by theirs.
 */
export function blockImages(markdown: MarkdownIt) {
  markdown.core.ruler.after('inline', 'block_images', liftImages);
}
/** Changes when the placement rules do, so cached PDFs are not reused across them. */
export const blockImagesSource = withoutImages.toString() + liftImages.toString();
