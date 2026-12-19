const paths: Record<string, string> = {
  plus: 'M12 5v14M5 12h14',
  document: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h5',
  search: 'm21 21-4.5-4.5M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  chevron: 'm9 5 7 7-7 7',
  down: 'm6 9 6 6 6-6',
  image: 'M3 3h18v18H3zM3 16l5-5 5 5 3-3 5 5M16 7h.01',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  history: 'M3 3v6h6M3 9a9 9 0 1 1-.1 6M12 7v5l3 2',
  undo: 'M3 5v6h6M3 11c2-6 16-7 17 2 1 4-3 7-6 7',
  redo: 'M21 5v6h-6M21 11c-2-6-16-7-17 2-1 4 3 7 6 7',
  link: 'm10 13 4-4M8 16l-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0M16 8l1-1a4 4 0 0 1 6 6l-5 5a4 4 0 0 1-6 0',
  table: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  list: 'M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01',
  quote: 'M3 4h7v8H5c0 4 3 5 3 5l-2 3s-4-2-4-7zm12 0h7v8h-5c0 4 3 5 3 5l-2 3s-4-2-4-7z',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18',
  check: 'm5 12 4 4L19 6',
  close: 'm6 6 12 12M6 18 18 6',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  copy: 'M9 9h12v12H9zM15 9V3H3v12h6',
  select: 'm4 3 6 18 3-8 8-3z',
  rect: 'M4 4h16v16H4z',
  ellipse: 'M21 12a9 7 0 1 1-18 0 9 7 0 0 1 18 0',
  arrow: 'M4 20 20 4M8 4h12v12',
  text: 'M4 4h16M12 4v16M8 20h8M4 4v4M20 4v4',
  blur: 'M4 4h16v16H4zM8 4v16M12 4v16M16 4v16M4 8h16M4 12h16M4 16h16',
  crop: 'M6 3v15h15M3 6h15v15',
  reset: 'M3 3v6h6M3 9a9 9 0 1 1 0 6',
  zoom: 'M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6',
  upload: 'M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5',
  warning: 'M12 3 1 21h22zM12 9v5M12 17h.01',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2',
  folder: 'M3 5h6l2 3h10v12H3z',
  spark: 'm12 2 3 7 7 3-7 3-3 7-3-7-7-3 7-3z',
  menu: 'M4 6h16M4 12h16M4 18h16',
  sidebar: 'M3 4h18v16H3zM9 4v16',
  strike: 'M4 12h16M17 7c-1-4-10-4-10 1 0 2 2 3 5 4M7 17c1 4 10 4 10-1 0-1-.4-2-1-2.6',
  ordered: 'M10 6h11M10 12h11M10 18h11M3 4.5 5 3.5v5M3 15.5c0-2 3-2 3 0 0 1.2-3 2-3 3.5h3',
  block: 'M8 8l-4 4 4 4M16 8l4 4-4 4',
  divider: 'M3 12h18M7 6h10M7 18h10',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  offline: 'M3 3l18 18M7 8a6 6 0 0 0-1 11h11M10 5a7 7 0 0 1 8 6 4 4 0 0 1 3 6',
  minus: 'M5 12h14',
  pencil: 'm4 20 1-5L16 4l4 4L9 19zM14 6l4 4',
  unlink: 'M10 6l2-2a5 5 0 0 1 7 7l-2 2M14 18l-2 2a5 5 0 0 1-7-7l2-2M4 4l16 16',
};
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] ?? paths.document} />
    </svg>
  );
}
