import { StateEffect, type Range } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { fileUrl } from '../core/api';
import { tr } from '../core/i18n';
import { isPicture, kindOfTarget, labelOf, parseLinks, targetsOf, viewOfExtra, viewWord, type FrameView, type LinkAt, type LinkKind } from '../core/links';
import { indexOf } from '../core/pins';
import { playSound } from '../core/player';
import { openScript, useSchemes } from '../core/schemes';
import { setting } from '../core/settings';
import { openFile, reveal, useApp, type MenuItem } from '../core/store';
import { cardAt, colourOf, openCard, viewOf as cardView } from '../core/world';
import { iconEl, type IconName } from '../ui/Icon';
import { SIGN, tipCard, untipCard } from './CardTip';
import { docs } from '../core/docs';
import { kindOf } from '../core/tree';
import { showFrame, useGallery, type FrameAt } from './Frames';
import { InlineMini, InlineSound, nodeTip, untipNode } from './Inline';
import { openLight } from './Media';

/*
 * Ссылки и вставки в тексте: вместо `[[…]]` — значок ноды или карточки, вместо `![[звук]]` — кнопка
 * звука, вместо `![[кадр]]` — сам кадр крупно, мини-картинкой или маленьким значком.
 * Пока курсор стоит на ссылке, виден её текст, чтобы его можно было править.
 */

/** Просьба перерисовать текст: сменились настройки вида или файлы проекта. */
export const relook = StateEffect.define<null>();

interface Seen { at: LinkAt; path: string | null; kind: LinkKind | null }
function see(at: LinkAt): Seen {
  const t = targetsOf();
  const path = t.resolve(at.target);
  return { at, path, kind: path ? kindOfTarget(path, t.dirs) : null };
}
const pictured = (s: Seen) => s.at.embed && s.kind !== null && isPicture(s.kind);
/** Кадр в строке — значок или мини-картинка. Крупно он показывается в плеере над текстом. */
const frameView = (s: Seen): 'mini' | 'hidden' => ((viewOfExtra(s.at.extra) ?? setting().frameView) === 'mini' ? 'mini' : 'hidden');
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
  else if (isPicture(kind)) { if (!showFrame(docs.current?.path ?? '', s.at.from)) openLight([{ path }], 0); }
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
    const now = frameView(s);
    (['hidden', 'mini'] as const).forEach((v, i) => items.push({ name: `${v === now ? '✓ ' : ''}${t(`opt.frameView.${v}`)}`, line: i === 0, run: () => { const l = at(); if (l) setView(view, l, v); } }));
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

const raw = Decoration.mark({ class: 'cm-wl' });
const rawBad = Decoration.mark({ class: 'cm-wl bad' });

/**
 * Строчные вставки для видимой части текста. `touched` говорит, стоит ли на месте курсор:
 * тогда показываем саму ссылку. Возвращает места ссылок, чтобы разметка Markdown их не трогала.
 */
export function wikiInline(view: EditorView, out: Range<Decoration>[], touched: (from: number, to: number) => boolean): [number, number][] {
  const { state } = view;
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
        widget = frameView(s) === 'mini' ? new Mini(s, label) : new Chip(s, label, false);
      } else if (at.embed && s.kind === 'sound') widget = new Sound(s, label);
      else widget = new Chip(s, label, false);
      out.push(Decoration.replace({ widget }).range(at.from, at.to));
    }
  }
  return spots;
}

/* Кадры текста для плеера над ним */

function framesOf(view: EditorView): FrameAt[] {
  const out: FrameAt[] = [];
  const { doc } = view.state;
  for (const at of parseLinks(doc.toString())) {
    if (!at.embed) continue;
    const s = see(at);
    if (!pictured(s)) continue;
    out.push({ path: s.path!, label: labelOf(at, s.path), at: at.from, line: doc.lineAt(at.from).number, video: kindOf(s.path!) === 'video', picture: s.kind === 'picture' });
  }
  return out;
}

/** Следит за кадрами в тексте и отдаёт их плееру над текстом. */
export const framesWatch = EditorView.updateListener.of((u) => {
  if (!u.docChanged && !u.transactions.some((t) => t.effects.some((e) => e.is(relook)))) return;
  const path = docs.current?.path;
  if (!path || docs.view !== u.view) return;
  const list = framesOf(u.view);
  const was = useGallery.getState().lists[path];
  if (was && was.length === list.length && was.every((f, i) => f.path === list[i]!.path && f.at === list[i]!.at && f.label === list[i]!.label)) return;
  useGallery.setState((st) => ({ lists: { ...st.lists, [path]: list } }));
});
