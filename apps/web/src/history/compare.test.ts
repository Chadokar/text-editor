import { expect, it } from 'vitest';
import { emptyEdits } from '@editor/shared';
import { parseMarkdown } from '../editor/markdown';
import { compareVersion } from './compare';

it('marks changed blocks and image edits independently', () => {
  const version = parseMarkdown('# Title\n\nPrevious text\n\n![Screenshot](/assets/a)');
  const current = parseMarkdown('# Title\n\nCurrent text\n\n![Screenshot](/assets/a)');
  const result = compareVersion(version, current, { a: emptyEdits() }, () => ({
    ...emptyEdits(),
    crop: { x: 0, y: 0, w: 0.5, h: 0.5 },
  }));
  expect([...result.blocks]).toEqual([version.firstChild!.nodeSize]);
  expect([...result.images]).toEqual(['a']);
  expect(result.summary).toBe('1 block differs · 1 image has different edits');
});
it('matches equal blocks only as many times as they appear in the current document', () => {
  const version = parseMarkdown('Same\n\nSame');
  const current = parseMarkdown('Same');
  expect(compareVersion(version, current, {}, () => undefined).blocks.size).toBe(1);
  expect(compareVersion(version, version, {}, () => undefined).summary).toBe(
    'Same as the current document',
  );
});
