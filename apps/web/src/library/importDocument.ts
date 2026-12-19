import MarkdownIt from 'markdown-it';

type Reference = { path: string; start: number; end: number; remote: boolean };
const parser = new MarkdownIt();
const markdownImage =
  /(?<!\\)!\[(?:\\.|[^\]\\])*\]\(\s*(?:<([^>\n]+)>|((?:\\.|[^\s()\\]|\([^()\n]*\))+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?\s*\)/dg;
export const isMarkdown = (file: File) => /\.md$/i.test(file.name);

export function imageReferences(markdown: string): Reference[] {
  const lines = markdown.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const codeBlocks = parser
    .parse(markdown, {})
    .filter((token) => token.type === 'fence' || token.type === 'code_block');
  const masked = lines.slice();
  for (const { map } of codeBlocks)
    if (map) for (let i = map[0]; i < map[1]; i++) masked[i] = masked[i].replace(/[^\r\n]/g, ' ');
  const inlineMasked = masked
    .join('')
    .replace(/(?<![\\`])(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g, (code) =>
      code.replace(/[^\r\n]/g, ' '),
    );
  const references: Reference[] = [];
  for (const match of inlineMasked.matchAll(markdownImage)) {
    const [start, end] = match.indices![1] ?? match.indices![2];
    const path = markdown.slice(start, end).replace(/\\([()])/g, '$1');
    references.push({
      path,
      start: match[1] !== undefined ? start - 1 : start,
      end: match[1] !== undefined ? end + 1 : end,
      remote: /^https?:\/\//i.test(path),
    });
  }
  return references;
}

function normalize(path: string) {
  try {
    path = decodeURIComponent(path);
  } catch {
    /* Keep malformed percent sequences literal. */
  }
  const parts: string[] = [];
  for (const part of path.replaceAll('\\', '/').toLowerCase().split('/')) {
    if (part === '..') {
      if (parts.length && parts.at(-1) !== '..') parts.pop();
      else parts.push(part);
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}
const dropPaths = new WeakMap<File, string>();
export const filePath = (file: File) => dropPaths.get(file) || file.webkitRelativePath || file.name;
export function matchImage(path: string, markdownPath: string, files: File[]) {
  const slash = markdownPath.lastIndexOf('/');
  const relative = normalize(`${markdownPath.slice(0, slash + 1)}${path}`);
  const suffix = normalize(path).replace(/^(?:\.\.\/)+/, '');
  const paths = files.map((file) => ({ file, path: normalize(filePath(file)) }));
  const match = (target: string) =>
    target
      ? paths.find((entry) => entry.path === target || entry.path.endsWith(`/${target}`))?.file
      : undefined;
  return (
    match(relative) ??
    match(suffix) ??
    paths.find((entry) => entry.path.split('/').at(-1) === suffix.split('/').at(-1))?.file
  );
}
export function rewriteImages(
  markdown: string,
  references: Reference[],
  assets: Map<string, string>,
) {
  let output = '';
  let offset = 0;
  for (const { path, start, end } of references) {
    const id = assets.get(path);
    if (!id) continue;
    output += markdown.slice(offset, start) + `/assets/${id}`;
    offset = end;
  }
  return output + markdown.slice(offset);
}
export function importTitle(markdown: string, filename: string) {
  const tokens = parser.parse(markdown, {});
  const h1 = tokens.findIndex((token) => token.type === 'heading_open' && token.tag === 'h1');
  const heading =
    h1 >= 0
      ? tokens[h1 + 1].children
          ?.filter((token) => token.nesting === 0)
          .map((token) => token.content)
          .join('')
          .trim()
      : '';
  return (heading || filename.replace(/\.md$/i, '')).slice(0, 200);
}

export async function droppedFiles(data: DataTransfer) {
  const fallback = Array.from(data.files);
  const entries = Array.from(data.items, (item) => item.webkitGetAsEntry?.()).filter(
    (entry): entry is FileSystemEntry => !!entry,
  );
  if (!entries.some((entry) => entry.isDirectory)) return fallback;
  async function walk(entry: FileSystemEntry): Promise<File[]> {
    if (entry.isFile)
      return new Promise((resolve, reject) => {
        (entry as FileSystemFileEntry).file((file) => {
          dropPaths.set(file, entry.fullPath.slice(1));
          resolve([file]);
        }, reject);
      });
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children: FileSystemEntry[] = [];
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (!batch.length) break;
      children.push(...batch);
    }
    return (await Promise.all(children.map(walk))).flat();
  }
  return (await Promise.all(entries.map(walk))).flat();
}
