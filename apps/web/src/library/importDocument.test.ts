import { describe, expect, it } from 'vitest';
import { imageReferences, importTitle, matchImage, rewriteImages } from './importDocument';

describe('Markdown import', () => {
  it('finds destinations and rewrites only image targets outside code', () => {
    const source = [
      '# Guide',
      '',
      '![a](<../Images/My picture.png> "Title")',
      "![b](./image%20name.png 'Note')",
      '![c](https://example.com/photo.png)',
      '`![inline](example.png)`',
      '',
      '~~~md',
      '![example](example.png)',
      '~~~',
    ].join('\n');
    const references = imageReferences(source);
    expect(references.map(({ path, remote }) => [path, remote])).toEqual([
      ['../Images/My picture.png', false],
      ['./image%20name.png', false],
      ['https://example.com/photo.png', true],
    ]);
    expect(
      rewriteImages(
        source,
        references,
        new Map([
          ['../Images/My picture.png', 'a'],
          ['./image%20name.png', 'b'],
          ['example.png', 'ignore'],
        ]),
      ),
    ).toBe(
      source
        .replace('<../Images/My picture.png>', '/assets/a')
        .replace('./image%20name.png', '/assets/b'),
    );
  });
  it('prefers relative paths and falls back to a case-insensitive basename', () => {
    const file = (name: string, webkitRelativePath: string) =>
      ({ name, webkitRelativePath }) as File;
    const first = file('my image.png', 'project/other/my image.png');
    const intended = file('My Image.png', 'project/images/My Image.png');
    expect(matchImage('../images/my%20image.png', 'project/docs/guide.md', [first, intended])).toBe(
      intended,
    );
    expect(
      matchImage('./renamed-directory/MY%20IMAGE.PNG', 'project/docs/guide.md', [first, intended]),
    ).toBe(first);
  });
  it('uses the first H1 or the filename', () => {
    expect(importTitle('Text\n\n# A **bold** heading', 'draft.md')).toBe('A bold heading');
    expect(importTitle('## Details', 'draft.md')).toBe('draft');
  });
});
