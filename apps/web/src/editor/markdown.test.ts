import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMarkdown, serializeMarkdown } from './markdown';

describe('portable markdown', () => {
  const cases = [
    '# Hello\n\n**bold** *em* ~~gone~~ `code` [a](https://example.com)',
    'before ![image](/assets/abc) after',
    '**before ![image](/assets/abc) after**',
    '*before ![first](/assets/abc) between ![second](/assets/def) after*',
    '[relative](./another.md) and [anchor](#section)',
    '> quote\n>\n> - one\n> - two\n\n3. three\n4. four',
    '```ts\nconst a = `hello`;\n```\n\n---\n\nline  \nbreak',
    '| left | right |\n| :--- | ---: |\n| a \\| b | **bold** |',
    '| a | b |\n| --- | --- |\n| `x\\|y` | [safe](https://example.com) |',
    '<script>alert(1)</script>\n\n[bad](javascript:alert(1))',
    ...readdirSync(resolve('fixtures/samples')).map((name) =>
      readFileSync(resolve('fixtures/samples', name, 'document.md'), 'utf8'),
    ),
  ];
  cases.forEach((source, i) =>
    it(`roundtrips case ${i + 1}`, () => {
      const doc = parseMarkdown(source);
      doc.check();
      const first = serializeMarkdown(doc),
        secondDoc = parseMarkdown(first);
      secondDoc.check();
      expect(serializeMarkdown(secondDoc)).toBe(first);
      expect(secondDoc.toJSON()).toEqual(doc.toJSON());
    }),
  );
  it('splits inline images into independent blocks', () => {
    const doc = parseMarkdown('before ![image](/assets/abc) after');
    expect(doc.childCount).toBe(3);
    expect(doc.child(1).type.name).toBe('image');
    expect(doc.child(1).attrs.assetId).toBe('abc');
  });
});
