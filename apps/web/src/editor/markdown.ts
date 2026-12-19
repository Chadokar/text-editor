import MarkdownIt from 'markdown-it';
import Token from 'markdown-it/lib/token.mjs';
import { Schema } from 'prosemirror-model';
import {
  schema as basicSchema,
  defaultMarkdownParser,
  defaultMarkdownSerializer,
  MarkdownParser,
  MarkdownSerializer,
} from 'prosemirror-markdown';
import { safeLink } from '@editor/shared';

const cellAttrs = {
  colspan: { default: 1 },
  rowspan: { default: 1 },
  colwidth: { default: null },
  align: { default: null },
};
let nodes = basicSchema.spec.nodes.update('heading', {
  ...basicSchema.spec.nodes.get('heading')!,
  content: 'inline*',
});
nodes = nodes.update('image', {
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,
  attrs: { assetId: { default: '' }, alt: { default: '' }, src: { default: '' } },
  parseDOM: [
    {
      tag: 'img',
      getAttrs: (dom) => ({
        assetId: dom.getAttribute('src')?.match(/^\/assets\/([\w-]+)$/)?.[1] ?? '',
        src: dom.getAttribute('src') ?? '',
        alt: dom.getAttribute('alt') ?? '',
      }),
    },
  ],
  toDOM: (node) => [
    'img',
    {
      src: node.attrs.assetId ? `/assets/${node.attrs.assetId}` : '',
      alt: node.attrs.alt,
      'data-asset-id': node.attrs.assetId,
    },
  ],
});
nodes = nodes.append({
  table: {
    group: 'block',
    content: 'table_row+',
    tableRole: 'table',
    isolating: true,
    parseDOM: [{ tag: 'table' }],
    toDOM: () => ['table', ['tbody', 0]],
  },
  table_row: {
    content: '(table_cell | table_header)+',
    tableRole: 'row',
    parseDOM: [{ tag: 'tr' }],
    toDOM: () => ['tr', 0],
  },
  table_cell: {
    content: 'inline*',
    attrs: cellAttrs,
    tableRole: 'cell',
    isolating: true,
    parseDOM: [{ tag: 'td' }],
    toDOM: (node) => [
      'td',
      { style: node.attrs.align ? `text-align:${node.attrs.align}` : null },
      0,
    ],
  },
  table_header: {
    content: 'inline*',
    attrs: cellAttrs,
    tableRole: 'header_cell',
    isolating: true,
    parseDOM: [{ tag: 'th' }],
    toDOM: (node) => [
      'th',
      { style: node.attrs.align ? `text-align:${node.attrs.align}` : null },
      0,
    ],
  },
});
export const schema = new Schema({
  nodes,
  marks: basicSchema.spec.marks
    .update('link', {
      ...basicSchema.spec.marks.get('link')!,
      parseDOM: [
        {
          tag: 'a[href]',
          getAttrs: (dom) =>
            safeLink(dom.getAttribute('href') ?? '')
              ? { href: dom.getAttribute('href'), title: dom.getAttribute('title') }
              : false,
        },
      ],
      toDOM: (mark) => [
        'a',
        {
          href: safeLink(mark.attrs.href) ? mark.attrs.href : '#',
          title: mark.attrs.title,
          rel: 'noopener noreferrer',
        },
        0,
      ],
    })
    .addToEnd('strikethrough', { parseDOM: [{ tag: 's' }, { tag: 'del' }], toDOM: () => ['s', 0] }),
});

const tokenizer = new MarkdownIt({ html: false, linkify: false, typographer: false });
tokenizer.enable(['table', 'strikethrough']);
tokenizer.validateLink = safeLink;
tokenizer.core.ruler.after('inline', 'block_images', (state) => {
  const result: Token[] = [];
  for (let i = 0; i < state.tokens.length; i++) {
    const open = state.tokens[i],
      inline = state.tokens[i + 1];
    if (
      open.type !== 'paragraph_open' ||
      inline?.type !== 'inline' ||
      !inline.children?.some((c) => c.type === 'image')
    ) {
      result.push(open);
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
      if (!children.some((child) => child.nesting === 0)) {
        children = [];
        return;
      }
      const content = new Token('inline', '', 0);
      content.children = children;
      result.push(
        new Token('paragraph_open', 'p', 1),
        content,
        new Token('paragraph_close', 'p', -1),
      );
      children = [];
    };
    for (const child of inline.children) {
      if (child.type === 'image') {
        for (const mark of [...marks].reverse())
          children.push(new Token(mark.type.replace(/_open$/, '_close'), mark.tag, -1));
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
});
export const parser = new MarkdownParser(schema, tokenizer, {
  ...defaultMarkdownParser.tokens,
  image: {
    node: 'image',
    getAttrs: (token) => ({
      assetId: token.attrGet('src')?.match(/^\/assets\/([\w-]+)$/)?.[1] ?? '',
      src: token.attrGet('src') ?? '',
      alt: token.content,
    }),
  },
  s: { mark: 'strikethrough' },
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'table_row' },
  th: {
    block: 'table_header',
    getAttrs: (token) => ({ align: token.attrGet('style')?.split(':')[1] ?? null }),
  },
  td: {
    block: 'table_cell',
    getAttrs: (token) => ({ align: token.attrGet('style')?.split(':')[1] ?? null }),
  },
});
export const serializer: MarkdownSerializer = new MarkdownSerializer(
  {
    ...defaultMarkdownSerializer.nodes,
    image(state, node) {
      state.write(
        `![${state.esc(node.attrs.alt || '').replace(/\]/g, '\\]')}](${node.attrs.assetId ? `/assets/${node.attrs.assetId}` : node.attrs.src.replace(/[\s()]/g, (c: string) => encodeURIComponent(c))})`,
      );
      state.closeBlock(node);
    },
    table(state, node) {
      node.forEach((row, _offset, index) => {
        const cells: string[] = [],
          aligns: string[] = [];
        row.forEach((cell) => {
          const paragraph = schema.nodes.paragraph.create(null, cell.content);
          cells.push(
            serializer
              .serialize(schema.nodes.doc.create(null, paragraph))
              .trim()
              .replace(/\n/g, ' ')
              .replace(/\|/g, '\\|'),
          );
          aligns.push(
            cell.attrs.align === 'center'
              ? ':---:'
              : cell.attrs.align === 'right'
                ? '---:'
                : cell.attrs.align === 'left'
                  ? ':---'
                  : '---',
          );
        });
        state.write(`| ${cells.join(' | ')} |\n`);
        if (!index) state.write(`| ${aligns.join(' | ')} |\n`);
      });
      state.closeBlock(node);
    },
  },
  {
    ...defaultMarkdownSerializer.marks,
    strikethrough: { open: '~~', close: '~~', mixable: true, expelEnclosingWhitespace: true },
  },
);

export const parseMarkdown = (value: string) => parser.parse(value);
export const serializeMarkdown = (doc: import('prosemirror-model').Node) =>
  serializer.serialize(doc);
