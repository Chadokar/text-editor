import { type Edits } from '@editor/shared';
import type { Node } from 'prosemirror-model';

export function compareVersion(
  version: Node,
  current: Node,
  versionEdits: Record<string, Edits>,
  currentEdits: (id: string) => Edits | undefined,
) {
  const key = (block: Node) => JSON.stringify(block.toJSON());
  const available = new Map<string, number>();
  current.forEach((node) => {
    const id = key(node);
    available.set(id, (available.get(id) ?? 0) + 1);
  });
  const blocks = new Set<number>();
  version.forEach((node, pos) => {
    const id = key(node);
    const count = available.get(id) ?? 0;
    if (count) available.set(id, count - 1);
    else if (node.type.name !== 'paragraph' || node.content.size) blocks.add(pos);
  });
  let added = 0;
  current.forEach((node) => {
    if (node.type.name === 'paragraph' && !node.content.size) return;
    const id = key(node);
    const count = available.get(id) ?? 0;
    if (count) {
      available.set(id, count - 1);
      added++;
    }
  });
  const images = new Set<string>();
  current.descendants((node) => {
    if (node.type.name !== 'image') return;
    const id: string = node.attrs.assetId;
    if (images.has(id) || !versionEdits[id]) return;
    const edits = currentEdits(id);
    if (edits && JSON.stringify(versionEdits[id]) !== JSON.stringify(edits)) images.add(id);
  });
  const count = Math.max(blocks.size, added);
  const summary =
    [
      count ? `${count} block${count === 1 ? '' : 's'} differ${count === 1 ? 's' : ''}` : '',
      images.size
        ? `${images.size} image${images.size === 1 ? ' has' : 's have'} different edits`
        : '',
    ]
      .filter(Boolean)
      .join(' · ') || 'Same as the current document';
  return { blocks, images, summary };
}
