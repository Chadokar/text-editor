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
    '## Heading ![image](/assets/abc) tail\n\nText',
    '| a | b |\n| --- | --- |\n| x ![image](/assets/abc) y | keep |\n\nText',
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
  it('keeps the text and columns of headings and tables, and puts their images below', () => {
    const image = '![image](/assets/abc)';
    expect(serializeMarkdown(parseMarkdown(`# Heading ${image} tail`)).trim()).toBe(
      `# Heading tail\n\n${image}`,
    );
    expect(serializeMarkdown(parseMarkdown(`# ${image}\n\nText`)).trim()).toBe(`${image}\n\nText`);
    const doc = parseMarkdown(
      `| A ${image} | B |\n| --- | --- |\n| x ${image} y | keep |\n| ${image} | last |`,
    );
    doc.check();
    expect(doc.content.content.map((node) => node.type.name)).toEqual([
      'table',
      'image',
      'image',
      'image',
    ]);
    const rows = doc.child(0).content.content;
    expect(rows.map((row) => row.content.content.map((cell) => cell.textContent))).toEqual([
      ['A', 'B'],
      ['x y', 'keep'],
      ['', 'last'],
    ]);
  });
});
