import { StateEffect, StateField, type EditorState, type Range } from '@codemirror/state';
import { Decoration, EditorView, showPanel, WidgetType, type DecorationSet, type Panel } from '@codemirror/view';
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fileUrl } from '../core/api';
import { tr, type Key } from '../core/i18n';
import { isPicture, kindOfTarget, labelOf, parseLinks, targetsOf, viewOfExtra, viewWord, type FrameView, type LinkAt, type LinkKind } from '../core/links';
import { indexOf } from '../core/pins';
import { playSound } from '../core/player';
import { openScript, useSchemes } from '../core/schemes';
import { setting } from '../core/settings';
import { openFile, reveal, useApp, type MenuItem } from '../core/store';
import { cardAt, colourOf, openCard, viewOf as cardView } from '../core/world';
import { iconEl, type IconName } from '../ui/Icon';
import { SIGN, tipCard, untipCard } from './CardTip';
import { InlineBig, InlineMini, InlineSound, nodeTip, untipNode } from './Inline';
import { openLight } from './Media';

/*
 * Ссылки и вставки в тексте: вместо `[[…]]` — значок ноды или карточки, вместо `![[звук]]` — кнопка
 * звука, вместо `![[кадр]]` — сам кадр крупно, мини-картинкой или маленьким значком.
 * Пока курсор стоит на ссылке, виден её текст, чтобы его можно было править.
 */

/** Просьба перерисовать текст: сменились настройки вида или файлы проекта. */
export const relook = StateEffect.define<null>();
/** «Все кадры»: один вид для всех кадров текста или `null`, чтобы каждый был таким, как задан. */
export const setFramesAll = StateEffect.define<FrameView | null>();

interface Seen { at: LinkAt; path: string | null; kind: LinkKind | null }
function see(at: LinkAt): Seen {
  const t = targetsOf();
  const path = t.resolve(at.target);
  return { at, path, kind: path ? kindOfTarget(path, t.dirs) : null };
}
const pictured = (s: Seen) => s.at.embed && s.kind !== null && isPicture(s.kind);
const frameView = (s: Seen, all: FrameView | null): FrameView => all ?? viewOfExtra(s.at.extra) ?? setting().frameView;
const urlOf = (path: string) => {
  const { project, entries } = useApp.getState();
  return project ? fileUrl(project.path, path, indexOf(entries).at.get(path)?.time) : '';
};

/* Действия */

function open(s: Seen, view: EditorView) {
  const { path, kind } = s;
  if (!path || !kind) {
    // Битую ссылку проще всего поправить руками: выделяем её цель.
    view.dispatch({ selection: { anchor: s.at.tFrom, head: s.at.tTo }, scrollIntoView: true });
    view.focus();
    return;
  }
  untipNode();
  untipCard();
  if (kind === 'node') openScript(path);
  else if (kind === 'card') openCard(path);
  else if (kind === 'sound') playSound(path, urlOf(path));
  else if (isPicture(kind)) openLight([{ path }], 0);
  else if (kind === 'folder') { reveal(path); useApp.setState({ picked: [path] }); }
  else openFile(path, { pin: true });
}

/** Ссылка, которой принадлежит вставка, по месту в тексте: у строчной — её начало, у крупного кадра — его строка. */
function linkNear(view: EditorView, dom: HTMLElement, path: string, block: boolean): LinkAt | null {
  let pos: number;
  try { pos = view.posAtDOM(dom); } catch { return null; }
  const line = view.state.doc.lineAt(Math.min(pos, view.state.doc.length));
  const all = parseLinks(line.text, line.from);
  if (!block) return all.find((l) => l.from === pos) ?? null;
  const t = targetsOf();
  return all.find((l) => l.embed && t.resolve(l.target) === path) ?? null;
}

/** Меняет вид одного кадра: пишет его словом после `|`. */
function setView(view: EditorView, at: LinkAt, v: FrameView) {
  const raw = view.state.sliceDoc(at.tFrom, at.tTo);
  view.dispatch({ changes: { from: at.from, to: at.to, insert: `![[${raw}|${viewWord(v, setting().lang)}]]` }, userEvent: 'input' });
}

function menu(e: MouseEvent, s: Seen, view: EditorView, at: () => LinkAt | null) {
  e.preventDefault();
  e.stopPropagation();
  const t = tr();
  const items: MenuItem[] = [];
  if (s.path) items.push({ name: t(s.kind === 'sound' ? 'node.play' : 'link.open'), run: () => open(s, view) }, { name: t('link.reveal'), run: () => { reveal(s.path!); useApp.setState({ picked: [s.path!] }); } });
  if (pictured(s)) {
    const now = viewOfExtra(s.at.extra) ?? setting().frameView;
    (['big', 'mini', 'hidden'] as const).forEach((v, i) => items.push({ name: `${v === now ? '✓ ' : ''}${t(`opt.frameView.${v}`)}`, line: i === 0, run: () => { const l = at(); if (l) setView(view, l, v); } }));
  }
  const unlink = () => {
    const l = at();
    if (l) view.dispatch({ changes: { from: l.from, to: l.to, insert: labelOf(l, s.path) }, userEvent: 'delete' });
  };
  items.push({ name: t('link.unlink'), line: true, run: unlink });
  useApp.setState({ menu: { x: e.clientX, y: e.clientY, items } });
}

/* React внутри вставок */

const roots = new WeakMap<HTMLElement, Root>();
function mount(el: HTMLElement, node: ReactNode) {
  const root = createRoot(el);
  roots.set(el, root);
  root.render(node);
}
function unmount(el: HTMLElement) {
  const root = roots.get(el);
  if (!root) return;
  roots.delete(el);
  // Не посреди отрисовки редактора: React просит снимать корни отдельно.
  setTimeout(() => root.unmount(), 0);
}

/* Вставки */

const ICONS: Record<LinkKind, IconName> = { node: 'graph', card: 'card', sound: 'wave', frame: 'film', picture: 'img', note: 'doc', folder: 'folder', file: 'file' };

/** Значок со ссылкой: нода, карточка, заметка, папка; кадр в скрытом виде; битая ссылка. */
class Chip extends WidgetType {
  constructor(readonly s: Seen, readonly label: string, readonly hidden: boolean) { super(); }
  override eq(o: Chip) { return o.s.path === this.s.path && o.s.kind === this.s.kind && o.label === this.label && o.hidden === this.hidden && o.s.at.target === this.s.at.target; }
  toDOM(view: EditorView) {
    const { s } = this;
    const el = document.createElement('span');
    el.className = `cm-chip k-${s.kind ?? 'bad'}${this.hidden ? ' k-hidden' : ''}`;
    const card = s.kind === 'card' ? cardAt(s.path) : undefined;
    let icon: IconName = s.kind ? ICONS[s.kind] : 'close';
    if (card) { icon = SIGN[cardView(card)] ?? 'card'; el.style.setProperty('--fx', colourOf(card)); }
    if (s.kind === 'node' && !useSchemes.getState().places.get(s.path!)?.main) el.classList.add('twig');
    const text = document.createElement('span');
    text.textContent = this.label;
    el.append(iconEl(icon, 14), text);
    el.title = s.path ? '' : tr()('link.missing', { name: s.at.target });
    el.onmousedown = (e) => { if (e.button === 0) e.preventDefault(); };
    el.onclick = () => open(s, view);
    el.oncontextmenu = (e) => menu(e, s, view, () => linkNear(view, el, s.path ?? '', false));
    el.onmouseenter = () => {
      if (s.kind === 'node' && setting().peek !== 'off') nodeTip(s.path!, el);
      else if (s.kind === 'card') tipCard(s.path!, el);
    };
    el.onmouseleave = () => { untipNode(); untipCard(); };
    return el;
  }
  override ignoreEvent() { return true; }
}

/** Звук прямо в строке: кнопка, имя и время. */
class Sound extends WidgetType {
  constructor(readonly s: Seen, readonly label: string) { super(); }
  override eq(o: Sound) { return o.s.path === this.s.path && o.label === this.label; }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-sound';
    el.oncontextmenu = (e) => menu(e, this.s, view, () => linkNear(view, el, this.s.path!, false));
    mount(el, createElement(InlineSound, { path: this.s.path!, label: this.label }));
    return el;
  }
  override destroy(el: HTMLElement) { unmount(el); }
  override ignoreEvent() { return true; }
}

/** Кадр картинкой в строке. */
class Mini extends WidgetType {
  constructor(readonly s: Seen, readonly label: string) { super(); }
  override eq(o: Mini) { return o.s.path === this.s.path && o.label === this.label; }
  toDOM(view: EditorView) {
    const el = document.createElement('span');
    el.className = 'cm-mini';
    const at = () => linkNear(view, el, this.s.path!, false);
    el.oncontextmenu = (e) => menu(e, this.s, view, at);
    mount(el, createElement(InlineMini, { path: this.s.path!, label: this.label, setView: (v: FrameView) => { const l = at(); if (l) setView(view, l, v); } }));
    return el;
  }
  override destroy(el: HTMLElement) { unmount(el); }
  override ignoreEvent() { return true; }
}

/** Кадр крупно: под строкой, где он вставлен. */
class Big extends WidgetType {
  constructor(readonly path: string, readonly label: string, readonly s: Seen) { super(); }
  override eq(o: Big) { return o.path === this.path && o.label === this.label; }
  get estimatedHeight() { return 320; }
  toDOM(view: EditorView) {
    const el = document.createElement('div');
    el.className = 'cm-big';
    const at = () => linkNear(view, el, this.path, true);
    el.oncontextmenu = (e) => menu(e, this.s, view, at);
    mount(el, createElement(InlineBig, { path: this.path, label: this.label, setView: (v: FrameView) => { const l = at(); if (l) setView(view, l, v); } }));
    return el;
  }
  override destroy(el: HTMLElement) { unmount(el); }
  override ignoreEvent() { return true; }
}

const raw = Decoration.mark({ class: 'cm-wl' });
const rawBad = Decoration.mark({ class: 'cm-wl bad' });

/**
 * Строчные вставки для видимой части текста. `touched` говорит, стоит ли на месте курсор:
 * тогда показываем саму ссылку. Возвращает места ссылок, чтобы разметка Markdown их не трогала.
 */
export function wikiInline(view: EditorView, out: Range<Decoration>[], touched: (from: number, to: number) => boolean): [number, number][] {
  const { state } = view;
  const all = state.field(frames, false)?.all ?? null;
  const spots: [number, number][] = [];
  let done = -1;
  for (const { from, to } of view.visibleRanges) {
    const a = state.doc.lineAt(Math.max(from, done + 1));
    const b = state.doc.lineAt(to);
    if (a.from > b.to || b.to <= done) continue;
    done = b.to;
    for (const at of parseLinks(state.sliceDoc(a.from, b.to), a.from)) {
      spots.push([at.from, at.to]);
      const s = see(at);
      if (touched(at.from, at.to)) { out.push((s.path ? raw : rawBad).range(at.from, at.to)); continue; }
      const label = labelOf(at, s.path);
      let widget: WidgetType;
      if (pictured(s)) {
        const v = frameView(s, all);
        widget = v === 'mini' ? new Mini(s, label) : new Chip(s, label, v === 'hidden');
      } else if (at.embed && s.kind === 'sound') widget = new Sound(s, label);
      else widget = new Chip(s, label, false);
      out.push(Decoration.replace({ widget }).range(at.from, at.to));
    }
  }
  return spots;
}

/* Крупные кадры и «Все кадры» */

interface Frames { all: FrameView | null; count: number; deco: DecorationSet }

function build(state: EditorState, all: FrameView | null): Frames {
  const out: Range<Decoration>[] = [];
  let count = 0;
  for (const at of parseLinks(state.doc.toString())) {
    if (!at.embed) continue;
    const s = see(at);
    if (!pictured(s)) continue;
    count++;
    if (frameView(s, all) !== 'big') continue;
    const line = state.doc.lineAt(at.from);
    out.push(Decoration.widget({ widget: new Big(s.path!, labelOf(at, s.path), s), block: true, side: 1 }).range(line.to));
  }
  return { all, count, deco: Decoration.set(out, true) };
}

const BAR: [FrameView | null, Key][] = [[null, 'frames.own'], ['big', 'opt.frameView.big'], ['mini', 'opt.frameView.mini'], ['hidden', 'opt.frameView.hidden']];
function framesBar(view: EditorView): Panel {
  const dom = document.createElement('div');
  dom.className = 'cm-framesbar';
  const name = document.createElement('span');
  const buttons = BAR.map(([v]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.onmousedown = (e) => e.preventDefault();
    b.onclick = () => view.dispatch({ effects: [setFramesAll.of(v), relook.of(null)] });
    return b;
  });
  const group = document.createElement('span');
  group.setAttribute('role', 'group');
  group.append(...buttons);
  dom.append(iconEl('film', 15), name, group);
  const sync = () => {
    const t = tr();
    name.textContent = t('frames.all');
    group.setAttribute('aria-label', t('frames.all'));
    const now = view.state.field(frames).all;
    buttons.forEach((b, i) => { b.textContent = t(BAR[i]![1]); b.setAttribute('aria-pressed', String(BAR[i]![0] === now)); });
  };
  sync();
  return { dom, top: true, update: sync };
}

export const frames = StateField.define<Frames>({
  create: (state) => build(state, null),
  update(v, tr) {
    let all = v.all;
    for (const e of tr.effects) if (e.is(setFramesAll)) all = e.value;
    if (tr.docChanged || all !== v.all || tr.effects.some((e) => e.is(relook))) return build(tr.state, all);
    return v;
  },
  provide: (f) => [EditorView.decorations.from(f, (v) => v.deco), showPanel.from(f, (v) => (v.count ? framesBar : null))],
});
