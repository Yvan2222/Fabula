import { create } from 'zustand';
import { api } from './api';
import { ACTIONS, DEFAULT_KEYS, type Keys } from './keys';
import { PALETTES, parsePalette, type Palette, type PaletteId } from './look';

/** Виды карточки: фигура в рост, подсказка как в игре, круг рун и широкий вид сверху. */
export const VIEWS = ['portrait', 'tooltip', 'circle', 'panorama'] as const;
export type ViewId = (typeof VIEWS)[number];
/** Аспект магии: от него у карточки цвет рамки. */
export interface Aspect { name: string; color: string }
export const ASPECTS: Aspect[] = [
  { name: 'Вода', color: '#5AB0FF' }, { name: 'Огонь', color: '#FF8552' }, { name: 'Земля', color: '#D0A264' }, { name: 'Воздух', color: '#BFE6EE' }, { name: 'Свет', color: '#FFD97A' },
  { name: 'Тьма', color: '#B583FF' }, { name: 'Природа', color: '#86D174' }, { name: 'Божественный', color: '#FFF0C4' }, { name: 'Демонический', color: '#F2705C' },
];

export interface Recent { path: string; name: string }

/** Варианты настроек с выбором. Первый в списке ничего не значит, обычное значение стоит в DEFAULTS. */
export const CHOICES = {
  style: ['grim', 'glass', 'line', 'calm'],
  corner: ['style', 'square', 'round'],
  font: ['style', 'plain', 'pixel', 'serif', 'hand'],
  dense: ['tight', 'mid', 'loose'],
  open: ['style', 'pixel', 'glass', 'slide', 'fade', 'none'],
  speed: ['slow', 'mid', 'fast'],
  save: ['now', 'sec', 'min'],
  drop: ['copy', 'move'],
  docFont: ['plain', 'mono'],
  frameView: ['hidden', 'mini'],
  lines: ['smooth', 'straight', 'angle'],
  dbl: ['open', 'rename'],
  peek: ['hover', 'click', 'off'],
  cardChar: VIEWS, cardItem: VIEWS, cardMagic: VIEWS, cardPlace: VIEWS, cardOther: VIEWS,
  modelFormat: ['obj', 'glb', 'fbx', 'bbmodel'],
  modelLight: ['soft', 'hard', 'flat'],
  modelPixels: ['auto', 'on', 'off'],
  modelUp: ['y', 'z'],
} as const;
type Choice = { [K in keyof typeof CHOICES]: (typeof CHOICES)[K][number] };

export interface Settings extends Choice {
  /** Имя готовой палитры, `own` для своей несохранённой или `file:<имя>` для темы из папки. */
  pal: string;
  own: Palette | null;
  scale: number;
  anim: boolean; amb: boolean; sysMotion: boolean;
  lang: string; fallback: boolean;
  keys: Keys;
  docSize: number; docWidth: number; spell: boolean; marks: boolean;
  /** Плеер кадров: справа от текста, когда окно достаточно широкое, и крупный ли он. */
  framesSide: boolean; framesBig: boolean;
  /** Ширина боковых колонок папки ноды. */
  nodeLeft: number; nodeRight: number;
  /** Проверять при запуске, нет ли новой версии. */
  updates: boolean;
  grid: boolean; snap: boolean; flow: boolean; carry: boolean;
  /** Мини-обзор ноды: через сколько появляется, играет ли в нём раскадровка и слышно ли её. */
  peekDelay: number; peekPlay: boolean; peekSound: boolean; counts: boolean;
  /** Столбцы с материалами в папке ноды. */
  sides: boolean; boardOpen: boolean;
  aspects: Aspect[];
  /** Подсказка карточки при наведении и столбец с её настройками. */
  cardTip: boolean; cardSide: boolean;
  modelMats: boolean; modelSpin: boolean; modelPlay: boolean;
  reopen: boolean; watch: boolean; hidden: boolean;
  copies: number; trash: number;
  recent: Recent[];
  treeOpen: boolean; treeWidth: number; volume: number;
  /** Обучение уже показано или пропущено. */
  tourSeen: boolean;
}

export const DEFAULTS: Settings = {
  pal: 'violet', own: null, style: 'grim', corner: 'style', font: 'style', dense: 'mid', scale: 100,
  anim: true, open: 'style', speed: 'mid', amb: true, sysMotion: true,
  lang: 'ru', fallback: true, keys: DEFAULT_KEYS,
  docSize: 16, docWidth: 780, docFont: 'plain', frameView: 'hidden', spell: true, marks: true, framesSide: true, framesBig: false,
  grid: true, snap: false, lines: 'smooth', dbl: 'open', carry: true, flow: true, peek: 'hover', peekDelay: 400, peekPlay: true, peekSound: false, counts: true, sides: true, boardOpen: true,
  aspects: ASPECTS, cardChar: 'portrait', cardItem: 'tooltip', cardMagic: 'circle', cardPlace: 'panorama', cardOther: 'tooltip', cardTip: true, cardSide: true,
  modelFormat: 'obj', modelLight: 'soft', modelPixels: 'auto', modelUp: 'y', modelMats: true, modelSpin: true, modelPlay: true,
  save: 'now', reopen: true, drop: 'copy', watch: true, hidden: false, updates: true, copies: 14, trash: 30,
  recent: [], treeOpen: true, treeWidth: 264, volume: 80, nodeLeft: 240, nodeRight: 320, tourSeen: false,
};

/** Границы чисел: и для ползунков, и для файла настроек, который поправили руками. */
export const RANGES = {
  scale: [80, 150, 5], docSize: [13, 26, 1], docWidth: [560, 1200, 20], copies: [1, 60, 1], trash: [1, 90, 1], treeWidth: [180, 560, 1], volume: [0, 100, 1], peekDelay: [100, 1500, 50], nodeLeft: [180, 520, 1], nodeRight: [220, 640, 1],
} as const satisfies Partial<Record<keyof Settings, readonly [number, number, number]>>;

export const SECTIONS = {
  look: ['pal', 'own', 'style', 'corner', 'font', 'dense', 'scale'],
  anim: ['anim', 'open', 'speed', 'amb', 'flow', 'sysMotion'],
  lang: ['lang', 'fallback'],
  keys: ['keys'],
  doc: ['docSize', 'docWidth', 'docFont', 'frameView', 'framesSide', 'framesBig', 'spell', 'marks'],
  graph: ['lines', 'grid', 'snap', 'carry', 'dbl', 'counts', 'peek', 'peekDelay', 'peekPlay'],
  cards: ['cardChar', 'cardItem', 'cardMagic', 'cardPlace', 'cardOther', 'cardTip', 'aspects'],
  models: ['modelFormat', 'modelMats', 'modelPixels', 'modelLight', 'modelUp', 'modelSpin', 'modelPlay'],
  sound: ['volume', 'peekSound'],
  files: ['reopen', 'drop', 'watch', 'hidden', 'updates'],
  backup: ['save', 'copies', 'trash'],
} as const satisfies Record<string, readonly (keyof Settings)[]>;
export type Section = keyof typeof SECTIONS;

/** Файл настроек мог остаться от другой версии или быть исправлен руками: берём только то, что подходит. */
export function readSettings(text: string | null): Settings {
  // Файл уже есть — значит, программу запускали раньше, и обучение новичку здесь ни к чему.
  const out: Settings = { ...DEFAULTS, keys: { ...DEFAULT_KEYS }, tourSeen: text !== null };
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text ?? '{}') as Record<string, unknown>;
  } catch {
    return out;
  }
  const put = out as unknown as Record<string, unknown>;
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const v = raw[k];
    if (k in CHOICES) {
      if ((CHOICES[k as keyof typeof CHOICES] as readonly unknown[]).includes(v)) put[k] = v;
    } else if (k in RANGES) {
      const [min, max] = RANGES[k as keyof typeof RANGES];
      if (typeof v === 'number' && Number.isFinite(v)) put[k] = Math.min(max, Math.max(min, v));
    } else if (typeof def === 'boolean' || typeof def === 'string') {
      if (typeof v === typeof def) put[k] = v;
    }
  }
  out.own = parsePalette(raw.own);
  if (Array.isArray(raw.aspects)) {
    const seen = new Set<string>();
    out.aspects = (raw.aspects as Partial<Aspect>[]).filter((a): a is Aspect => typeof a?.name === 'string' && !!a.name.trim() && /^#[0-9a-f]{6}$/i.test(a.color ?? '') && !seen.has(a.name) && !!seen.add(a.name)).slice(0, 60).map(({ name, color }) => ({ name, color }));
  }
  const keys = (raw.keys ?? {}) as Record<string, unknown>;
  for (const a of ACTIONS) if (typeof keys[a] === 'string') out.keys[a] = keys[a];
  if (Array.isArray(raw.recent)) {
    out.recent = raw.recent.filter((r): r is Recent => typeof r?.path === 'string' && typeof r?.name === 'string').slice(0, 8);
  }
  return out;
}

interface Store { s: Settings; ready: boolean; load(): Promise<void>; set(patch: Partial<Settings>): void; reset(section: Section): void }

let timer: ReturnType<typeof setTimeout> | undefined;
let waiting = false;
export async function flushSettings() {
  clearTimeout(timer);
  if (!waiting) return;
  waiting = false;
  await api.settingsSave(JSON.stringify(useSettings.getState().s, null, 2));
}

export const useSettings = create<Store>((set, get) => ({
  s: DEFAULTS,
  ready: false,
  load: async () => set({ s: readSettings(await api.settingsLoad().catch(() => null)), ready: true }),
  set: (patch) => {
    set({ s: { ...get().s, ...patch } });
    waiting = true;
    clearTimeout(timer);
    timer = setTimeout(() => void flushSettings().catch(() => {}), 300);
  },
  reset: (section) => get().set(Object.fromEntries(SECTIONS[section].map((k) => [k, DEFAULTS[k]])) as Partial<Settings>),
}));

export const useSetting = <K extends keyof Settings>(k: K) => useSettings((z) => z.s[k]);
export const setting = () => useSettings.getState().s;

/** Темы из папки «Темы». */
export interface FileTheme { id: string; file: string; name: string; pal: Palette }
interface ThemeStore { list: FileTheme[]; load(): Promise<void> }
export const useThemes = create<ThemeStore>((set) => ({
  list: [],
  load: async () => {
    const files = await api.dataList('themes').catch(() => []);
    const list: FileTheme[] = [];
    for (const f of files) {
      try {
        const raw = JSON.parse(f.text) as { name?: unknown };
        const pal = parsePalette(raw);
        if (pal) list.push({ id: `file:${f.name}`, file: f.name, name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : f.name, pal });
      } catch { /* не тема, пропускаем */ }
    }
    set({ list });
  },
}));

export function paletteOf(s: Pick<Settings, 'pal' | 'own'>, files: FileTheme[]): Palette {
  if (s.pal === 'own' && s.own) return s.own;
  return files.find((f) => f.id === s.pal)?.pal ?? PALETTES[s.pal as PaletteId] ?? PALETTES.violet;
}
