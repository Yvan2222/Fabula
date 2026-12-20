/** Палитра: девять цветов, которые выбирает человек. Остальные оттенки считаются из них. */
export interface Palette { acc: string; bg: string; panel: string; main: string; text: string; ref: string; scr: string; say: string; aud: string }
export type Colour = keyof Palette;

export const COLOURS: Colour[] = ['acc', 'bg', 'panel', 'main', 'text', 'ref', 'scr', 'say', 'aud'];

const part = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
export const mix = (a: string, b: string, t: number) =>
  '#' + [0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t).toString(16).padStart(2, '0')).join('');

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const lum = (c: string) => 0.2126 * channel(part(c, 0) / 255) + 0.7152 * channel(part(c, 1) / 255) + 0.0722 * channel(part(c, 2) / 255);
export const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const base = (acc: string, bg: string): Palette => ({
  acc, bg, panel: mix(bg, acc, 0.09), main: mix(bg, acc, 0.3), text: '#ECE9F0',
  ref: '#6FD3C0', scr: '#EDE6D2', say: '#F2AC6B', aud: '#82BDF8',
});

export const PALETTES = {
  violet: base('#B79CFF', '#1C1A26'),
  red: base('#FF8C78', '#21191B'),
  green: base('#8BD693', '#171F1B'),
  blue: base('#7DBBFF', '#171C27'),
  gold: base('#F2C55C', '#201C15'),
} as const satisfies Record<string, Palette>;
export type PaletteId = keyof typeof PALETTES;

/** Все оттенки окна. Ключ становится CSS-переменной: `rail` → `--rail`. */
export function derive(p: Palette): Record<string, string> {
  const { acc, bg, panel, main, text } = p;
  const dark = lum(text) > lum(bg);
  return {
    acc, bg, panel, deep: main, tx: text,
    mu: mix(text, bg, 0.2),
    rail: mix(bg, '#000000', dark ? 0.3 : 0.1),
    bg2: mix(bg, acc, 0.03),
    side: mix(bg, acc, 0.055),
    raise: mix(bg, acc, 0.15),
    ln: mix(bg, acc, 0.2),
    bd: mix(bg, mix(acc, text, 0.35), 0.45),
    sel: mix(bg, acc, 0.28),
    chip: mix(bg, acc, 0.32),
    chipInk: mix(acc, text, 0.68),
    tab: mix(bg, acc, 0.36),
    ink: lum(acc) > 0.18 ? mix(acc, '#000000', 0.85) : '#FFFFFF',
    warn: dark ? '#FF9A8A' : '#A62B1B',
    world: '#F29BB8', brd: '#A9D4F2',
    ref: p.ref, scr: p.scr, say: p.say, aud: p.aud,
  };
}

const HEX = /^#[0-9a-f]{6}$/i;

/** Читает тему из файла. Чего нет или что испорчено, берёт из фиолетовой. `null` — это вообще не тема. */
export function parsePalette(raw: unknown): Palette | null {
  if (!raw || typeof raw !== 'object') return null;
  const src = raw as Record<string, unknown>;
  const got = COLOURS.filter((k) => typeof src[k] === 'string' && HEX.test(src[k] as string));
  if (!got.includes('acc') && !got.includes('bg')) return null;
  const start = base(got.includes('acc') ? (src.acc as string) : PALETTES.violet.acc, got.includes('bg') ? (src.bg as string) : PALETTES.violet.bg);
  for (const k of got) start[k] = src[k] as string;
  return start;
}
