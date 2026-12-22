const PATHS = {
  folder: 'M3 6h6l2 3h10v10H3z',
  img: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01',
  doc: 'M6 3h8l4 4v14H6zM9 12h6M9 16h6',
  talk: 'M4 5h16v11H11l-5 4v-4H4z',
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3M8 21h8',
  rec: 'M12 7a5 5 0 1 0 .01 0z',
  stop: 'M7 7h10v10H7z',
  wave: 'M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4',
  graph: 'M3 4h7v5H3zM14 15h7v5h-7zM6.5 9v8.5H14',
  film: 'M3 5h18v14H3zM7 5v14M17 5v14M3 10h4M3 14h4M17 10h4M17 14h4',
  book: 'M4 4h7q1 0 1 1v15q0-1-1-1H4zM20 4h-7q-1 0-1 1v15q0-1 1-1h7z',
  cube: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  files: 'M8 3h8l4 4v10H8zM4 7v14h11',
  search: 'M10.500 4a6.500 6.500 0 1 0 .01 0zM15.500 15.500L21 21',
  gear: 'M10 3h4l.6 2.700 2.100 1.200 2.600-.9 2 3.500-2 1.800v2.400l2 1.800-2 3.500-2.600-.9-2.100 1.200L14 21h-4l-.6-2.700-2.100-1.200-2.600.9-2-3.500 2-1.800v-2.400l-2-1.800 2-3.500 2.600.9 2.100-1.200zM12 9a3 3 0 1 0 .01 0z',
  newFile: 'M13 3H6v18h12V9M13 3v6h5M12 12v6M9 15h6',
  newFolder: 'M3 6h6l2 3h10v10H3zM12 11.500v5M9.500 14h5',
  collapse: 'M5 4h14M5 20h14M12 8v3M12 13v3M9 9.500l3 2 3-2M9 14.500l3-2 3 2',
  close: 'M6 6l12 12M18 6L6 18',
  caret: 'M9 5l7 7-7 7',
  down: 'M5 9l7 7 7-7',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6',
  clock: 'M12 3a9 9 0 1 0 .01 0zM12 7v5l4 2',
  back: 'M9 6l-6 6 6 6M3 12h18',
  check: 'M5 13l5 5L20 6',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  copy: 'M8 8h12v12H8zM16 8V4H4v12h4',
  plus: 'M12 5v14M5 12h14',
  undo: 'M8 5L4 9l4 4M4 9h10a5.500 5.500 0 0 1 0 11H9',
  redo: 'M16 5l4 4-4 4M20 9H10a5.500 5.500 0 0 0 0 11h5',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14M16 5v14',
  prev: 'M18 5v14l-10-7zM6 5v14',
  next: 'M6 5v14l10-7zM18 5v14',
  pin: 'M9 3h6l-1 7 4 4H6l4-4zM12 14v7',
  expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  turn: 'M20 12a8 8 0 1 1-2.300-5.600M20 4v5h-5',
  home: 'M4 11.500L12 4l8 7.500M6.500 9.500V20h11V9.500',
  card: 'M5 3h14v18H5zM12 7l3.500 4.500L12 16l-3.500-4.500zM8 18.500h8',
  globe: 'M12 3a9 9 0 1 0 .01 0zM3 12h18M12 3c-5 5-5 13 0 18M12 3c5 5 5 13 0 18',
  person: 'M8 3h8v7H8zM6 12h12v9H6zM10 6.500h.01M14 6.500h.01',
  gem: 'M12 3l8 9-8 9-8-9zM12 3v18M4 12h16',
  rune: 'M12 3a9 9 0 1 0 .01 0zM12 7l4 7H8zM12 14v3',
  land: 'M3 19h18M5 19l5-9 4 6 2-3 4 6M16 7h.01',
  side: 'M3 5h18v14H3zM15 5v14',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, color, width = 1.8, turn }: { name: IconName; size?: number; color?: string; width?: number; turn?: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color ?? 'currentColor'} strokeWidth={width}
      strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" style={{ flex: 'none', transform: turn ? `rotate(${turn}deg)` : undefined }}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** Тот же значок без React: для вставок в текст, которые рисует редактор. */
export function iconEl(name: IconName, size = 14, width = 1.8): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': width, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, String(v));
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name]);
  svg.append(path);
  return svg;
}
