/** Hue in degrees; saturation and value from 0 to 1. */
export type Hsv = { h: number; s: number; v: number };

/** Reads `#rgb` or `#rrggbb`, with or without the hash, as a lowercase six-digit color. */
export function parseHex(text: string) {
  const digits = /^#?([\da-f]{3}|[\da-f]{6})$/i.exec(text.trim())?.[1].toLowerCase();
  if (!digits) return undefined;
  return `#${digits.length === 3 ? digits.replace(/./g, '$&$&') : digits}`;
}

export function toHex({ h, s, v }: Hsv) {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    const value = v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)));
    return Math.round(value * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`;
}

export function toHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const v = Math.max(r, g, b),
    range = v - Math.min(r, g, b);
  const sector = !range
    ? 0
    : v === r
      ? (g - b) / range
      : v === g
        ? 2 + (b - r) / range
        : 4 + (r - g) / range;
  return { h: (sector * 60 + 360) % 360, s: v && range / v, v };
}
