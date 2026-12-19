import { readFile, readdir } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { root } from './config';
import type { Documents } from './documents';

export async function seed(documents: Documents) {
  if ((documents.db.prepare('SELECT count(*) AS n FROM documents').get() as { n: number }).n)
    return;
  const samples = join(root, 'fixtures', 'samples');
  const directories = (await readdir(samples)).sort().map((name) => join(samples, name));
  directories.push(join(root, 'fixtures', 'sample'));
  for (const directory of directories) {
    let markdown = await readFile(join(directory, 'document.md'), 'utf8');
    const paths = [
      ...new Set(
        [...markdown.matchAll(/!\[[^\]]*\]\((?:\.\/)?(images\/[^)]+)\)/g)].map((m) => m[1]),
      ),
    ];
    for (const relative of paths) {
      const path = resolve(directory, relative);
      if (!path.startsWith(resolve(directory) + sep)) continue;
      const asset = await documents.assets.upload(await readFile(path));
      markdown = markdown
        .replaceAll(`(./${relative})`, `(/assets/${asset.id})`)
        .replaceAll(`(${relative})`, `(/assets/${asset.id})`);
    }
    const doc = documents.create(markdown.match(/^#\s+(.+)/)?.[1] ?? 'Sample document', markdown);
    documents.version(doc.id, 'Original document');
  }
}
