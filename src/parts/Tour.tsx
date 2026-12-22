import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouse } from 'react';
import { create } from 'zustand';
import { docs } from '../core/docs';
import { useT, type Key } from '../core/i18n';
import type { Action } from '../core/keys';
import { openSample, PLAN, SCHEME } from '../core/sample';
import { openScript, useSchemes } from '../core/schemes';
import { setting, useSettings } from '../core/settings';
import { openFile, openProject, toast, useApp } from '../core/store';
import type { Project } from '../core/types';
import { openWorld } from '../core/world';
import { comboText } from './Settings';
import { newProject } from './Start';
import { closeWheel, toggleWheel } from './Wheel';

/*
 * Обучение: подсветка частей окна по шагам и карточка с объяснением рядом.
 * Показывается при самом первом запуске, потом его можно пройти снова из подсказок по F1.
 * Работает на учебном проекте, чтобы человеку было на что смотреть.
 */

const NAMES = ['welcome', 'tree', 'rail', 'scheme', 'node', 'page', 'plan', 'wheel', 'frames', 'world', 'done'] as const;
type Name = (typeof NAMES)[number];
const LAST = NAMES.length - 1;
/** Шаги с номером: без приветствия и последней карточки. */
const COUNTED = NAMES.length - 2;

interface TourState { on: boolean; step: number; back: Project | null; busy: boolean }
export const useTour = create<TourState>(() => ({ on: false, step: 0, back: null, busy: false }));
export const tourOn = () => useTour.getState().on;

/** Запускает обучение с приветствия. Открытый сейчас проект запоминается, чтобы в конце в него вернуться. */
export function startTour() {
  useApp.setState({ section: null, palette: false });
  useTour.setState({ on: true, step: 0, back: useApp.getState().project, busy: false });
}

/* Где что лежит в окне */

interface Box { x: number; y: number; w: number; h: number }
const boxOf = (el: Element | null | undefined): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 2 && r.height > 2 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};
const union = (list: (Box | null)[]): Box | null => {
  const got = list.filter((b): b is Box => !!b);
  if (!got.length) return null;
  const x = Math.min(...got.map((b) => b.x)), y = Math.min(...got.map((b) => b.y));
  return { x, y, w: Math.max(...got.map((b) => b.x + b.w)) - x, h: Math.max(...got.map((b) => b.y + b.h)) - y };
};
const inside = (b: Box | null, of: Box | null): Box | null => {
  if (!b || !of) return b;
  const x = Math.max(b.x, of.x), y = Math.max(b.y, of.y);
  const w = Math.min(b.x + b.w, of.x + of.w) - x, h = Math.min(b.y + b.h, of.y + of.h) - y;
  return w > 2 && h > 2 ? { x, y, w, h } : null;
};
const grow = (b: Box | null, by: number): Box | null => b && { x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 };
const q = (sel: string) => document.querySelector(sel);
const view = () => boxOf(q('.view'));

const mainNode = () => [...document.querySelectorAll('.graph .nd.main')].find((e) => e.getAttribute('aria-label')?.endsWith('Спор чародеев')) ?? q('.graph .nd.main');
const nodePath = () => useSchemes.getState().all.find((s) => s.path === SCHEME)?.nodes.find((n) => !n.parent && n.name === 'Спор чародеев')?.path ?? `${SCHEME}/Спор чародеев`;

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function until(test: () => boolean, ms = 3000) {
  for (let t = 0; t < ms && !test(); t += 60) await wait(60);
}

/** Мини-обзор ноды появляется при наведении: показываем его так, будто мышь уже над нодой. */
function hoverNode() {
  const node = mainNode();
  const field = q('.graph .canvas');
  if (node && field) field.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: node, pointerType: 'mouse' }));
}

/** Плеер и круг ищут курсор в плане: ставим его в конец строки с кадром. */
async function openPlan() {
  openFile(PLAN, { pin: true });
  await until(() => useApp.getState().active === PLAN && !!docs.view?.dom.isConnected && !!q('.view .cm-content'));
}

interface Step {
  /** Что открыть перед шагом. */
  open?: () => Promise<void> | void;
  /** Что убрать, уходя с шага. */
  leave?: () => void;
  /** Что подсветить. Без этого затемняется всё окно, а карточка встаёт посередине. */
  spot?: () => Box | null;
  /** Куда ставить карточку, если хватает места. */
  sides?: Side[];
  /** Сочетание, которое подставляется в подсказку шага. */
  keys?: Action;
  width?: number;
}
type Side = 'right' | 'below' | 'above' | 'left' | 'inside';

const showTree = () => { useSettings.getState().set({ treeOpen: true }); useApp.setState({ section: null, palette: false }); openFile(SCHEME, { pin: true }); };
const STEPS: Record<Name, Step> = {
  welcome: { width: 440 },
  tree: { open: showTree, spot: () => boxOf(q('.side')), sides: ['right'] },
  rail: { open: showTree, spot: () => boxOf(q('.rail')), sides: ['right'], keys: 'find' },
  scheme: {
    open: () => { openFile(SCHEME, { pin: true }); },
    spot: () => inside(grow(union([...document.querySelectorAll('.graph .nd')].map(boxOf)), 18), boxOf(q('.graph'))) ?? boxOf(q('.graph')),
    sides: ['below', 'above', 'left', 'right'], keys: 'moment',
  },
  node: {
    open: async () => { openFile(SCHEME, { pin: true }); await until(() => !!mainNode()); await wait(250); hoverNode(); },
    spot: () => grow(union([boxOf(mainNode()), boxOf(q('.graph .glance'))]), 8),
    sides: ['right', 'below', 'left', 'above'], keys: 'twig',
  },
  page: { open: () => { openScript(nodePath()); }, spot: view, sides: ['inside'] },
  plan: { open: openPlan, spot: () => inside(grow(boxOf(q('.view .cm-content')), 10), view()), sides: ['below', 'left', 'right'] },
  wheel: {
    open: async () => {
      await openPlan();
      const v = docs.view;
      if (!v) return;
      const line = v.state.doc.line(Math.min(3, v.state.doc.lines));
      v.dispatch({ selection: { anchor: line.to } });
      closeWheel(false);
      toggleWheel(v);
    },
    leave: () => closeWheel(false),
    spot: () => grow(boxOf(q('.wheel')), 6),
    sides: ['right', 'left', 'below', 'above'], keys: 'insert',
  },
  frames: { open: openPlan, spot: () => inside(grow(boxOf(q('.view .gallery')), 6), view()), sides: ['below', 'left', 'right', 'inside'] },
  world: { open: () => openWorld(), spot: () => inside(grow(union([boxOf(q('.worldgrid')), boxOf(q('.catalog.world header'))]), 10), view()), sides: ['below', 'inside'] },
  done: { width: 440, keys: 'help' },
};

/* Где встанет карточка */

const TOUR_KEYS = ['ArrowRight', 'ArrowLeft', 'Enter', 'Escape'];

interface Place { x: number; y: number; arrow: '' | 'left' | 'up' | 'down' | 'right'; at: number }
const GAP = 22, EDGE = 16;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
function placeCard(spot: Box | null, sides: Side[], w: number, h: number): Place {
  const W = innerWidth, H = innerHeight;
  if (!spot) return { x: (W - w) / 2, y: Math.max(EDGE, (H - h) / 2 - 30), arrow: '', at: 0 };
  for (const side of [...sides, 'inside' as const]) {
    if (side === 'right' && spot.x + spot.w + GAP + w + EDGE <= W) {
      const y = clamp(spot.y, EDGE, H - h - EDGE);
      return { x: spot.x + spot.w + GAP, y, arrow: 'left', at: clamp(spot.y + Math.min(spot.h, 90) / 2 - y - 7, 16, h - 30) };
    }
    if (side === 'left' && spot.x - GAP - w >= EDGE) {
      const y = clamp(spot.y, EDGE, H - h - EDGE);
      return { x: spot.x - GAP - w, y, arrow: 'right', at: clamp(spot.y + Math.min(spot.h, 90) / 2 - y - 7, 16, h - 30) };
    }
    if (side === 'below' && spot.y + spot.h + GAP + h + EDGE <= H) {
      const x = clamp(spot.x, EDGE, W - w - EDGE);
      return { x, y: spot.y + spot.h + GAP, arrow: 'up', at: clamp(spot.x + Math.min(spot.w, 120) / 2 - x - 7, 18, w - 32) };
    }
    if (side === 'above' && spot.y - GAP - h >= EDGE) {
      const x = clamp(spot.x, EDGE, W - w - EDGE);
      return { x, y: spot.y - GAP - h, arrow: 'down', at: clamp(spot.x + Math.min(spot.w, 120) / 2 - x - 7, 18, w - 32) };
    }
    if (side === 'inside') {
      return { x: clamp(spot.x + spot.w - w - 24, EDGE, W - w - EDGE), y: clamp(spot.y + spot.h - h - 24, EDGE, H - h - EDGE), arrow: '', at: 0 };
    }
  }
  return { x: (W - w) / 2, y: (H - h) / 2, arrow: '', at: 0 };
}

/* Слой */

export function TourLayer() {
  const on = useTour((s) => s.on);
  return on && <Tour />;
}

function finish() {
  const s = setting();
  closeWheel(false);
  useTour.setState({ on: false, busy: false });
  if (!s.tourSeen) useSettings.getState().set({ tourSeen: true });
}

function Tour() {
  const t = useT();
  const { step, back, busy } = useTour();
  const keys = useSettings((z) => z.s.keys);
  const name = NAMES[step]!;
  const def = STEPS[name];
  const [spot, setSpot] = useState<Box | null>(null);
  const [size, setSize] = useState({ h: 260, vw: innerWidth, vh: innerHeight });
  const card = useRef<HTMLDivElement>(null);
  const project = useApp((s) => s.project);
  // Пока программа что-то спрашивает (например, о несохранённом), обучение отходит в сторону, чтобы вопрос было видно.
  const asking = useApp((s) => !!s.ask);

  // Подсветка следит за окном: части открываются не сразу и могут сдвинуться.
  useEffect(() => {
    const look = () => {
      const next = def.spot?.() ?? null;
      setSpot((was) => (was && next && Math.abs(was.x - next.x) + Math.abs(was.y - next.y) + Math.abs(was.w - next.w) + Math.abs(was.h - next.h) < 1 ? was : next));
      setSize((s) => (s.vw === innerWidth && s.vh === innerHeight ? s : { ...s, vw: innerWidth, vh: innerHeight }));
    };
    look();
    const id = setInterval(look, 120);
    return () => clearInterval(id);
  }, [def]);

  useLayoutEffect(() => {
    const h = card.current?.offsetHeight;
    if (h && Math.abs(h - size.h) > 1) setSize((s) => ({ ...s, h }));
  });
  // Открытая страница может забрать фокус себе (редактор сценария): возвращаем его карточке, чтобы стрелки листали шаги.
  useEffect(() => {
    const back = () => card.current?.focus({ preventScroll: true });
    back();
    const id = setTimeout(back, 300);
    return () => clearTimeout(id);
  }, [step, busy]);

  const go = async (to: number) => {
    if (busy) return;
    const next = clamp(to, 0, LAST);
    STEPS[name].leave?.();
    if (step === 0 && next === 1) {
      useTour.setState({ busy: true });
      const ok = await openSample().catch(() => false);
      if (!useTour.getState().on) return;
      if (!ok) {
        useTour.setState({ busy: false });
        toast(t('tour.failed'), { bad: true });
        return finish();
      }
    }
    useTour.setState({ busy: true, step: next });
    try {
      await STEPS[NAMES[next]!].open?.();
    } finally {
      useTour.setState({ busy: false });
    }
  };
  const skip = () => {
    finish();
    toast(t('tour.again', { keys: comboText(keys.help) || 'F1' }), { key: 'tour' });
  };
  const returning = !!back && back.path !== project?.path;
  const done = () => {
    finish();
    if (returning) void openProject(back.path);
    else newProject();
  };
  const press = (e: { key: string; target: EventTarget | null; preventDefault(): void }) => {
    if (e.key === 'Escape') { e.preventDefault(); return name === 'done' ? finish() : skip(); }
    if ((e.target as HTMLElement | null)?.closest?.('button') && e.key === 'Enter') return;
    if (e.key === 'ArrowRight' || e.key === 'Enter') { e.preventDefault(); if (name === 'done') done(); else void go(step + 1); }
    if (e.key === 'ArrowLeft' && step > 1 && name !== 'done') { e.preventDefault(); void go(step - 1); }
  };

  // Фокус мог уйти в подсвеченную часть окна, например в редактор открытой страницы. Пока человек сам туда не щёлкнул,
  // стрелки, Enter и Esc листают обучение. Щёлкнул и печатает — клавиши его.
  const touched = useRef(false);
  useEffect(() => { touched.current = false; }, [step]);
  useEffect(() => {
    const poke = (e: PointerEvent) => { if (!(e.target as HTMLElement | null)?.closest?.('.tour')) touched.current = true; };
    addEventListener('pointerdown', poke, true);
    return () => removeEventListener('pointerdown', poke, true);
  }, []);
  useEffect(() => {
    const away = (e: KeyboardEvent) => {
      const at = e.target as HTMLElement | null;
      if (card.current?.contains(at) || !TOUR_KEYS.includes(e.key)) return;
      if (touched.current && at?.closest?.('input, textarea, select, .cm-content, [contenteditable=true]')) return;
      e.stopPropagation();
      press(e);
    };
    addEventListener('keydown', away, true);
    return () => removeEventListener('keydown', away, true);
  });
  const hold = (e: ReactMouse) => { e.preventDefault(); card.current?.focus({ preventScroll: true }); };

  const w = Math.min(def.width ?? 420, innerWidth - EDGE * 2);
  const place = placeCard(spot, def.sides ?? [], w, size.h);
  const text = (part: 'title' | 'text' | 'try') => t(`tour.${name}.${part}` as Key, { keys: comboText(def.keys ? keys[def.keys] : '') || '—' });
  const hasTry = name !== 'welcome';
  const counted = name !== 'welcome' && name !== 'done';
  const nextText = name === 'welcome' ? (busy ? t('tour.making') : t('tour.go')) : name === 'done' ? (returning ? t('tour.back', { name: back!.name }) : t('tour.create')) : step === COUNTED ? t('tour.finish') : t('tour.next');
  const skipText = name === 'welcome' ? t('tour.skip') : name === 'done' ? (returning ? t('tour.stay') : t('tour.keep')) : t('tour.skipAll');

  if (asking) return null;
  return (
    <div className="tour" data-tour="">
      {spot ? (
        <>
          <div className="tourblock" onMouseDown={hold} style={{ left: 0, top: 0, width: size.vw, height: Math.max(0, spot.y) }} />
          <div className="tourblock" onMouseDown={hold} style={{ left: 0, top: spot.y + spot.h, width: size.vw, height: Math.max(0, size.vh - spot.y - spot.h) }} />
          <div className="tourblock" onMouseDown={hold} style={{ left: 0, top: spot.y, width: Math.max(0, spot.x), height: spot.h }} />
          <div className="tourblock" onMouseDown={hold} style={{ left: spot.x + spot.w, top: spot.y, width: Math.max(0, size.vw - spot.x - spot.w), height: spot.h }} />
          <div className="tourspot" aria-hidden="true" style={{ left: spot.x, top: spot.y, width: spot.w, height: spot.h }} />
        </>
      ) : <div className="tourdim" aria-hidden="true" onMouseDown={hold} />}
      <div ref={card} className="tourcard" role="dialog" aria-label={t('tour.label')} aria-busy={busy} tabIndex={-1} onKeyDown={press} style={{ left: place.x, top: place.y, width: w }}>
        <div key={step} className="tourin">
          <i className="stud" aria-hidden="true" /><i className="stud" aria-hidden="true" /><i className="stud" aria-hidden="true" /><i className="stud" aria-hidden="true" />
          {place.arrow && <span className={`tourarrow ${place.arrow}`} aria-hidden="true" style={place.arrow === 'left' || place.arrow === 'right' ? { top: place.at } : { left: place.at }} />}
          {name === 'welcome' && <Welcome />}
          {counted && (
            <div className="tourcount">
              <span>{t('tour.step', { n: step, all: COUNTED })}</span>
              <span className="pips" aria-hidden="true">{Array.from({ length: COUNTED }, (_, i) => <i key={i} className={i + 1 === step ? 'now' : i + 1 < step ? 'past' : ''} />)}</span>
            </div>
          )}
          <h2 className={`hd ${counted ? '' : 'big'}`}>{text('title')}</h2>
          <p>{text('text')}</p>
          {hasTry && (
            <div className="tourtry">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z" /></svg>
              <span>{text('try')}</span>
            </div>
          )}
          <div className="touracts">
            <button type="button" className="tourskip" onClick={name === 'done' ? finish : skip}>{skipText}</button>
            {counted && step > 1 && <button type="button" className="btn" disabled={busy} onClick={() => void go(step - 1)}>{t('tour.prev')}</button>}
            <button type="button" className="btn main" disabled={busy} onClick={() => (name === 'done' ? done() : void go(step + 1))}>{nextText}</button>
          </div>
          {name === 'welcome' && <div className="tourkeys">{t('tour.keys')}</div>}
        </div>
      </div>
    </div>
  );
}

/** Картинка приветствия: схема из трёх нод с искрами. */
function Welcome() {
  const sparks: [number, number, number, string, number][] = [[18, 14, 6, 'var(--tourgold)', 0], [64, 52, 4, 'var(--acc)', 0.6], [300, 18, 5, 'var(--tourgold)', 1.1], [352, 58, 4, '#7fb6f5', 1.8], [120, 66, 3, '#f29bb8', 2.3], [250, 70, 3, '#62d3a6', 0.9]];
  return (
    <div className="tourpic" aria-hidden="true">
      {sparks.map(([x, y, s, c, d], i) => <span key={i} className="spark" style={{ left: x, top: y, width: s, height: s, background: c, animationDelay: `${d}s` }} />)}
      <svg width="240" height="84" viewBox="0 0 240 84">
        <path d="M14 52 C60 52 60 22 120 22 C180 22 180 52 226 52" stroke="var(--acc)" strokeWidth="3" fill="none" />
        <rect x="2" y="40" width="40" height="22" fill="var(--panel)" stroke="var(--acc)" strokeWidth="2" />
        <rect x="100" y="10" width="40" height="22" fill="var(--acc)" />
        <rect x="198" y="40" width="40" height="22" fill="var(--panel)" stroke="var(--acc)" strokeWidth="2" />
        <path d="M120 32 V64" stroke="var(--tx)" strokeWidth="2" />
        <rect x="106" y="64" width="28" height="14" fill="none" stroke="var(--tx)" strokeWidth="2" />
      </svg>
    </div>
  );
}
