import icon from '../assets/icon.png';

/*
 * Лого «Фабулы»: иконка-книга и название пиксельными буквами с объёмной тенью.
 * Первая буква золотая, как «Ф» на обложке. Буквы нарисованы по сетке: 2 клетки толщина, 9 клеток высота,
 * «Ф» выходит на клетку вверх и вниз. Если в названии есть буква без рисунка (свой перевод), лого не рисуется.
 */

const A = ['..####..', '.##..##.', '##....##', '##....##', '##....##', '########', '##....##', '##....##', '##....##'];
const U = ['##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '.######.'];
export const GLYPHS: Record<string, string[]> = {
  Ф: ['....##....', '....##....', '.########.', '##..##..##', '##..##..##', '##..##..##', '##..##..##', '.########.', '....##....', '....##....', '....##....'],
  А: A,
  A,
  Б: ['########', '##......', '##......', '#######.', '##....##', '##....##', '##....##', '##....##', '#######.'],
  У: ['##....##', '##....##', '##....##', '##....##', '.#######', '......##', '......##', '##....##', '.######.'],
  Л: ['...#####', '..##..##', '..##..##', '..##..##', '..##..##', '..##..##', '..##..##', '.##...##', '##....##'],
  F: ['########', '##......', '##......', '##......', '######..', '##......', '##......', '##......', '##......'],
  B: ['#######.', '##....##', '##....##', '##....##', '#######.', '##....##', '##....##', '##....##', '#######.'],
  U,
  L: ['##......', '##......', '##......', '##......', '##......', '##......', '##......', '##......', '########'],
};
const TALL = 11;
const GAP = 2;

export interface Word { width: number; first: string; rest: string; firstShade: string; restShade: string }

/** Клетки слова, склеенные в полоски по строкам, как пути SVG. null — если какой-то буквы нет. */
export function wordPaths(text: string): Word | null {
  const letters = [...text.toUpperCase()];
  if (!letters.length || !letters.every((ch) => GLYPHS[ch])) return null;
  const first: [number, number][] = [];
  const rest: [number, number][] = [];
  let x = 0;
  letters.forEach((ch, i) => {
    const g = GLYPHS[ch]!;
    const top = Math.floor((TALL - g.length) / 2);
    g.forEach((line, r) => [...line].forEach((v, c) => v === '#' && (i ? rest : first).push([x + c, top + r])));
    x += g[0]!.length + GAP;
  });
  const path = (cells: [number, number][], d: number) => {
    const rows = new Map<number, number[]>();
    for (const [cx, cy] of cells) rows.set(cy, [...(rows.get(cy) ?? []), cx]);
    let out = '';
    for (const [y, xs] of [...rows].sort((a, b) => a[0] - b[0])) {
      xs.sort((a, b) => a - b);
      let s = xs[0]!;
      let p = s;
      for (const v of [...xs.slice(1), null]) {
        if (v === p + 1) {
          p = v;
          continue;
        }
        out += `M${s + d} ${y + d}h${p - s + 1}v1h-${p - s + 1}z`;
        if (v !== null) s = p = v;
      }
    }
    return out;
  };
  return { width: x - GAP, first: path(first, 0), rest: path(rest, 0), firstShade: path(first, 1), restShade: path(rest, 1) };
}

/** Название пиксельными буквами. unit — размер клетки в пикселях. */
export function Wordmark({ text, unit }: { text: string; unit: number }) {
  const w = wordPaths(text);
  if (!w) return null;
  return (
    <svg className="wordmark" role="img" aria-label={text} width={(w.width + 1) * unit} height={(TALL + 1) * unit} viewBox={`0 0 ${w.width + 1} ${TALL + 1}`} shapeRendering="crispEdges">
      <path className="wm-gold-shade" d={w.firstShade} />
      <path className="wm-shade" d={w.restShade} />
      <path className="wm-gold" d={w.first} />
      <path className="wm-face" d={w.rest} />
    </svg>
  );
}

/** Иконка программы: книга, в которой пишут пером. */
export function AppIcon({ size }: { size: number }) {
  return <img className="appicon" src={icon} alt="" width={size} height={size} draggable={false} />;
}
