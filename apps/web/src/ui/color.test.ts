import { expect, it } from 'vitest';
import { parseHex, toHex, toHsv } from './color';

it('round-trips colors through hue, saturation and value', () => {
  for (const hex of ['#000000', '#ffffff', '#808080', '#d92d20', '#2e7d32', '#1d5fd1', '#ff00fe'])
    expect(toHex(toHsv(hex))).toBe(hex);
  expect(toHsv('#00ff00')).toEqual({ h: 120, s: 1, v: 1 });
  expect(toHex({ h: 360, s: 1, v: 1 })).toBe('#ff0000');
});

it('accepts short and unprefixed hex colors and rejects anything else', () => {
  expect(parseHex(' 0AF ')).toBe('#00aaff');
  expect(parseHex('#4C5D44')).toBe('#4c5d44');
  for (const text of ['', '#12', '12345', 'red', '#12345g']) expect(parseHex(text)).toBeUndefined();
});
