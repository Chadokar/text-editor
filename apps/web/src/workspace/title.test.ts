import { describe, expect, it } from 'vitest';
import { parseMarkdown } from '../editor/markdown';
import { followHeading, untitled } from './title';

describe('document titles', () => {
  it('follows a linked first heading, trims the result, and falls back when the heading is removed', () => {
    expect(followHeading(untitled, parseMarkdown(''), parseMarkdown('# Guide'))).toBe('Guide');
    expect(followHeading('Guide', parseMarkdown('# Guide'), parseMarkdown('# Updated guide'))).toBe(
      'Updated guide',
    );
    expect(
      followHeading(
        'Guide',
        parseMarkdown('# Guide'),
        parseMarkdown('Paragraph\n\n# Later heading'),
      ),
    ).toBe(untitled);
    expect(
      followHeading('', parseMarkdown(''), parseMarkdown(`# ${'a'.repeat(230)}`)),
    ).toHaveLength(200);
  });
  it('keeps a manual title and ignores headings below level one', () => {
    expect(followHeading('My document', parseMarkdown('# Guide'), parseMarkdown('# Update'))).toBe(
      'My document',
    );
    expect(followHeading(untitled, parseMarkdown(''), parseMarkdown('## Guide'))).toBe(untitled);
  });
});
