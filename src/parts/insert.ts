import { MapMode, Prec, StateEffect, StateField, type Extension } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { create } from 'zustand';
import { linkTo } from '../core/links';

/*
 * Меню вставки при наборе: `@` (или `[[`) — ноды и карточки, `/` (или `![[`) — звуки, кадры, картинки.
 * Редактор следит, где начался запрос и что набрано после него; сам список рисует React (`Inline.tsx`).
 */

export type AskKind = '@' | '/';
/** `from` — где стоит знак, `skip` — его длина (`@` или `[[`). */
interface Ask { kind: AskKind; from: number; skip: number }

/** Что показывает меню. `place` — где в окне строка с запросом. */
export interface Asking { view: EditorView; kind: AskKind; from: number; to: number; query: string; place: { left: number; top: number; bottom: number } }
export interface Choice { path: string; embed: boolean }
interface MenuState {
  now: Asking | null;
  at: number;
  /** Что сейчас в списке: меню кладёт сюда, клавиши берут отсюда. */
  shown: Choice[];
}
export const useInsert = create<MenuState>(() => ({ now: null, at: 0, shown: [] }));

export const closeAsk = StateEffect.define<null>();
/** Перед этими знаками запрос не начинается: внутри слова «и/или» или адреса меню не нужно. */
const OPEN = /[\s([{«"'„“—–-]/;

function opened(state: EditorView['state'], from: number, text: string): Ask | null {
  const before = from > 0 ? state.sliceDoc(from - 1, from) : '';
  if (text === '@' || text === '/') return !before || OPEN.test(before) ? { kind: text, from, skip: 1 } : null;
  if (text === '[' && before === '[') return state.sliceDoc(from - 2, from - 1) === '!' ? { kind: '/', from: from - 2, skip: 3 } : { kind: '@', from: from - 1, skip: 2 };
  return null;
}

const ask = StateField.define<Ask | null>({
  create: () => null,
  update(v, tr) {
    if (tr.effects.some((e) => e.is(closeAsk))) return null;
    if (tr.docChanged && tr.isUserEvent('input.type')) {
      let fresh: Ask | null = null;
      // Быстрый набор иногда приходит одним куском («и /»): смотрим на последний знак вставки.
      tr.changes.iterChanges((_a, _b, fromB, toB, ins) => { if (toB > fromB) fresh = opened(tr.state, toB - 1, ins.sliceString(ins.length - 1)) ?? fresh; });
      if (fresh) return fresh;
    }
    if (!v) return null;
    const from = tr.changes.mapPos(v.from, 1, MapMode.TrackDel);
    if (from === null) return null;
    const { state } = tr;
    const sel = state.selection.main;
    const sign = v.skip === 1 ? v.kind : v.skip === 2 ? '[[' : '![[';
    if (!sel.empty || sel.head < from + v.skip || state.sliceDoc(from, from + v.skip) !== sign) return null;
    const query = state.sliceDoc(from + v.skip, sel.head);
    // Запрос живёт до конца строки, двух пробелов подряд или длинного хвоста.
    if (query.includes('\n') || query.startsWith(' ') || query.includes('  ') || query.length > 60) return null;
    return from === v.from ? v : { ...v, from };
  },
});

function sync(view: EditorView) {
  const a = view.state.field(ask, false) ?? null;
  const was = useInsert.getState().now;
  if (!a || !view.hasFocus) {
    if (was?.view === view) useInsert.setState({ now: null, at: 0 });
    return;
  }
  const head = view.state.selection.main.head;
  const query = view.state.sliceDoc(a.from + a.skip, head);
  const box = view.coordsAtPos(a.from);
  if (!box) return;
  // У `[[` закрывающие скобки могли набрать заранее: заменяем и их.
  const to = a.skip > 1 && view.state.sliceDoc(head, head + 2) === ']]' ? head + 2 : head;
  const fresh = !was || was.view !== view || was.from !== a.from || was.query !== query;
  useInsert.setState((s) => ({ now: { view, kind: a.kind, from: a.from, to, query, place: { left: box.left, top: box.top, bottom: box.bottom } }, at: fresh ? 0 : s.at }));
}

/** Вставляет ссылку на выбранное вместо набранного запроса: самую короткую, что ведёт только туда. */
export function pick(c: Choice) {
  const now = useInsert.getState().now;
  if (!now) return;
  const { view, from, to } = now;
  const link = `${c.embed ? '!' : ''}[[${linkTo(c.path)}]]`;
  view.dispatch({ changes: { from, to, insert: link }, selection: { anchor: from + link.length }, effects: closeAsk.of(null), userEvent: 'input.complete', scrollIntoView: true });
  view.focus();
}

function key(view: EditorView, move: 'down' | 'up' | 'pageDown' | 'pageUp' | 'pick'): boolean {
  const { now, at, shown } = useInsert.getState();
  if (!now || now.view !== view) return false;
  const n = shown.length;
  if (move === 'pick') {
    const c = shown[at];
    if (!c) { view.dispatch({ effects: closeAsk.of(null) }); return false; }
    pick(c);
    return true;
  }
  if (!n) return true;
  const step = move === 'down' ? 1 : move === 'up' ? -1 : move === 'pageDown' ? 8 : -8;
  const next = Math.abs(step) === 1 ? (at + step + n) % n : Math.max(0, Math.min(n - 1, at + step));
  useInsert.setState({ at: next });
  return true;
}

export const closeMenu = (view: EditorView) => { if (view.state.field(ask, false)) view.dispatch({ effects: closeAsk.of(null) }); };

export const insertMenu: Extension = [
  ask,
  EditorView.updateListener.of((u) => {
    if (u.docChanged || u.selectionSet || u.focusChanged || u.geometryChanged || u.startState.field(ask, false) !== u.state.field(ask, false)) sync(u.view);
  }),
  Prec.highest(keymap.of([
    { key: 'ArrowDown', run: (v) => key(v, 'down') },
    { key: 'ArrowUp', run: (v) => key(v, 'up') },
    { key: 'PageDown', run: (v) => key(v, 'pageDown') },
    { key: 'PageUp', run: (v) => key(v, 'pageUp') },
    { key: 'Enter', run: (v) => key(v, 'pick') },
    { key: 'Tab', run: (v) => key(v, 'pick') },
    { key: 'Escape', run: (v) => { if (!v.state.field(ask, false)) return false; v.dispatch({ effects: closeAsk.of(null) }); return true; } },
  ])),
];
