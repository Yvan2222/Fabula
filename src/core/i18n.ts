import { create } from 'zustand';
import en from '../lang/en.json';
import ru from '../lang/ru.json';
import type { DataFile } from './types';

export type Key = keyof typeof ru;
/** Ключ с тремя формами числа: `files` → `files.one`, `files.few`, `files.many`. */
export type CountKey = { [K in Key]: K extends `${infer B}.many` ? B : never }[Key];
export type Dict = Partial<Record<Key, string>>;
export type Vars = Record<string, string | number>;

export interface Lang { id: string; name: string; code: string; dict: Dict; own: boolean; done: number }

export const KEYS = (Object.keys(ru) as Key[]).filter((k) => !k.startsWith('_'));
const BUILT: Lang[] = [
  { id: 'ru', name: 'Русский', code: 'ru', dict: ru, own: false, done: KEYS.length },
  { id: 'en', name: 'English', code: 'en', dict: en, own: false, done: KEYS.length },
];

/** Файл перевода: строки берём только известные и только текст. Не переведённой считается строка, равная русской. */
export function readLang(file: DataFile): Lang | null {
  let raw: unknown;
  try {
    raw = JSON.parse(file.text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const dict: Dict = {};
  let done = 0;
  for (const k of KEYS) {
    const v = src[k];
    if (typeof v !== 'string' || !v.trim()) continue;
    dict[k] = v;
    if (v !== ru[k]) done++;
  }
  const text = (k: string) => (typeof src[k] === 'string' ? (src[k] as string).trim() : '');
  let code = text('_code') || 'ru';
  try {
    Intl.getCanonicalLocales(code);
  } catch {
    code = 'ru';
  }
  return { id: `own:${file.name}`, name: text('_name') || file.name, code, dict, own: true, done };
}

/** Заготовка для нового перевода: все строки, пока с русским текстом. */
export const template = () => JSON.stringify({ ...ru, _name: 'Мой язык', _code: 'ru' }, null, 2);

const fill = (s: string, vars?: Vars) => (vars ? s.replace(/\{(\w+)\}/g, (all, k: string) => String(vars[k] ?? all)) : s);

export interface Translate {
  (key: Key, vars?: Vars): string;
  n(key: CountKey, n: number, vars?: Vars): string;
  code: string;
}

export function translator(lang: Lang, fallback: boolean): Translate {
  const pick = (key: Key) => lang.dict[key] ?? (fallback ? ru[key] : key);
  const t = ((key: Key, vars?: Vars) => fill(pick(key), vars)) as Translate;
  const rules = new Intl.PluralRules(lang.code);
  t.n = (key, n, vars) => {
    const form = rules.select(n);
    const name = `${key}.${form === 'one' || form === 'few' ? form : 'many'}` as Key;
    return fill(lang.dict[name] ?? lang.dict[`${key}.many` as Key] ?? ru[name], { n: n.toLocaleString(lang.code), ...vars });
  };
  t.code = lang.code;
  return t;
}

interface LangState { langs: Lang[]; t: Translate; use(id: string, fallback: boolean): void; setFiles(files: DataFile[]): void }

export const useLang = create<LangState>((set, get) => ({
  langs: BUILT,
  t: translator(BUILT[0]!, true),
  use: (id, fallback) => {
    const lang = get().langs.find((l) => l.id === id) ?? BUILT[0]!;
    document.documentElement.lang = lang.code;
    set({ t: translator(lang, fallback) });
  },
  setFiles: (files) => set({ langs: [...BUILT, ...files.map(readLang).filter((l) => l !== null)] }),
}));

export const useT = () => useLang((s) => s.t);
/** Для мест вне React. */
export const tr = () => useLang.getState().t;
