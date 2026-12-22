import type { EditorView } from '@codemirror/view';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import { docs } from '../core/docs';
import { GROUPS, search, SOUND_GROUPS, useEverything, type Group } from '../core/find';
import { useT } from '../core/i18n';
import { linkTo } from '../core/links';
import { titleOf } from '../core/store';
import { stemOf } from '../core/tree';
import { Icon } from '../ui/Icon';
import { embeds, GROUP_ICON, GROUP_TINT, GROUP_TITLE } from './groups';
import { Listen, Look } from './InsertMenu';
import { Recorder } from './Recorder';

/*
 * Круговое меню вставки: по сочетанию клавиш (обычно Ctrl+Пробел) у курсора открывается круг
 * с разделами, а после выбора раздела — список его файлов. Выбранное встаёт туда, где был курсор.
 */

interface WheelState {
  view: EditorView | null;
  mode: 'ring' | 'list' | null;
  /** Куда вставлять: выделение в тексте на момент открытия. */
  from: number;
  to: number;
  /** Центр круга в окне. */
  x: number;
  y: number;
  hover: number;
  group: Group;
  query: string;
  at: number;
  recording: boolean;
}
const useWheel = create<WheelState>(() => ({ view: null, mode: null, from: 0, to: 0, x: 0, y: 0, hover: 0, group: 'nodes', query: '', at: 0, recording: false }));
const R = 180;

/** Открыть круг у курсора; если он уже открыт — закрыть. */
export function toggleWheel(view: EditorView | null) {
  if (useWheel.getState().mode) return closeWheel();
  if (!view || !view.dom.isConnected) return;
  const { from, to, head } = view.state.selection.main;
  const box = view.coordsAtPos(head) ?? view.dom.getBoundingClientRect();
  const x = Math.max(R + 10, Math.min(innerWidth - R - 10, box.left));
  // Под строкой, если там хватает места, иначе над ней.
  const y = box.bottom + 2 * R + 40 < innerHeight ? box.bottom + R + 12 : Math.max(R + 10, box.top - R - 12);
  useWheel.setState({ view, mode: 'ring', from, to, x, y, query: '', at: 0, recording: false });
}
export function closeWheel(focus = true) {
  const { view } = useWheel.getState();
  useWheel.setState({ mode: null, recording: false });
  if (focus && view?.dom.isConnected) view.focus();
}
const openList = (i: number) => useWheel.setState({ mode: 'list', hover: i, group: GROUPS[i]!, query: '', at: 0, recording: false });
const toRing = () => useWheel.setState({ mode: 'ring', recording: false });

/** Вставляет ссылку на путь туда, где был курсор. */
function put(path: string, embed: boolean) {
  const { view, from, to } = useWheel.getState();
  closeWheel(false);
  if (!view?.dom.isConnected) return;
  const link = `${embed ? '!' : ''}[[${linkTo(path)}]]`;
  view.dispatch({ changes: { from, to, insert: link }, selection: { anchor: from + link.length }, userEvent: 'input.complete', scrollIntoView: true });
  view.focus();
}

/** Сектор круга i из восьми: от внутреннего радиуса до внешнего. */
function wedge(i: number) {
  const p = (r: number, deg: number) => `${(R + r * Math.cos((deg * Math.PI) / 180)).toFixed(1)} ${(R + r * Math.sin((deg * Math.PI) / 180)).toFixed(1)}`;
  const a0 = -90 + i * 45 - 22.5, a1 = a0 + 45;
  return `M ${p(177, a0)} A 177 177 0 0 1 ${p(177, a1)} L ${p(67, a1)} A 67 67 0 0 0 ${p(67, a0)} Z`;
}
const RAYS = GROUPS.map((_, i) => {
  const a = ((-90 + i * 45 + 22.5) * Math.PI) / 180;
  return [R + 67 * Math.cos(a), R + 67 * Math.sin(a), R + 177 * Math.cos(a), R + 177 * Math.sin(a)] as const;
});

export function Wheel() {
  const t = useT();
  const s = useWheel();
  const all = useEverything();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const here = docs.current?.path ?? '';
  const counts = useMemo(() => Object.fromEntries(GROUPS.map((g) => [g, all.filter((f) => f.group === g).length])) as Record<Group, number>, [all]);
  const items = useMemo(() => (s.mode === 'list' ? (search(all, s.query, [s.group], 200, here)[0]?.items ?? []) : []), [all, s.mode, s.query, s.group, here]);
  const notes = s.group === 'notes';
  // У аудиозаметок первая строка — «Записать новую».
  const rows = notes ? items.length + 1 : items.length;

  useLayoutEffect(() => {
    if (s.mode === 'ring') box.current?.focus();
    if (s.mode === 'list') field.current?.focus();
  }, [s.mode]);
  useLayoutEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [s.at, s.mode]);

  if (!s.mode) return null;
  const hover = GROUPS[s.hover]!;
  const choose = (k: number) => {
    if (notes && k === 0) return useWheel.setState({ recording: true });
    const f = items[notes ? k - 1 : k];
    if (f) put(f.path, embeds(s.group));
  };
  const ringKey = (e: React.KeyboardEvent) => {
    const n = Number(e.key);
    const step = (d: number) => useWheel.setState({ hover: (s.hover + d + 8) % 8 });
    if (n >= 1 && n <= 8) openList(n - 1);
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') step(1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') step(-1);
    else if (e.key === 'Enter' || e.key === ' ') openList(s.hover);
    else if (e.key === 'Escape') closeWheel();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const listKey = (e: React.KeyboardEvent) => {
    if (s.recording) { if (e.key === 'Escape') { e.preventDefault(); useWheel.setState({ recording: false }); } return; }
    if (e.key === 'ArrowDown') useWheel.setState({ at: Math.min(rows - 1, s.at + 1) });
    else if (e.key === 'ArrowUp') useWheel.setState({ at: Math.max(0, s.at - 1) });
    else if (e.key === 'Enter') choose(s.at);
    else if (e.key === 'Escape' || (e.key === 'Backspace' && !s.query)) toRing();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const title = stemOf(titleOf(here)) || t('rec.note');

  return (
    <div className="wheellayer">
      <div className="wheelscrim" onMouseDown={(e) => { e.preventDefault(); closeWheel(); }} />
      {s.mode === 'ring' && (
        <div ref={box} className="wheel" tabIndex={-1} role="menu" aria-label={t('wheel.title')} style={{ left: s.x - R, top: s.y - R }} onKeyDown={ringKey}>
          <svg className="wheelface" width={2 * R} height={2 * R} viewBox={`0 0 ${2 * R} ${2 * R}`} aria-hidden="true">
            <circle cx={R} cy={R} r={178} className="rim" />
            <path d={wedge(s.hover)} style={{ fill: `color-mix(in srgb, ${GROUP_TINT[hover]} 22%, transparent)`, stroke: GROUP_TINT[hover] }} className="lit" />
            {RAYS.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} className="ray" />)}
            <circle cx={R} cy={R} r={66} className="hub" />
            {[[R, 2], [R, 2 * R - 2], [2, R], [2 * R - 2, R]].map(([x, y], i) => <rect key={i} x={x! - 3.5} y={y! - 3.5} width={7} height={7} className="stud" />)}
          </svg>
          <div className="wheelhub">
            <b className="hd" style={{ color: GROUP_TINT[hover] }}>{t(GROUP_TITLE[hover])}</b>
            <small>{t('wheel.count', { n: counts[hover] })}</small>
          </div>
          {GROUPS.map((g, i) => {
            const a = ((-90 + i * 45) * Math.PI) / 180;
            return (
              <button
                key={g} type="button" role="menuitem" className={`wheelitem ${i === s.hover ? 'on' : ''}`} data-group={g}
                style={{ left: R + 122 * Math.cos(a) - 43, top: R + 122 * Math.sin(a) - 32 }}
                onMouseEnter={() => useWheel.setState({ hover: i })} onFocus={() => useWheel.setState({ hover: i })} onClick={() => openList(i)}
              >
                <Icon name={GROUP_ICON[g]} size={24} color={GROUP_TINT[g]} />
                <span>{t(GROUP_TITLE[g])}</span>
                <small aria-hidden="true">{i + 1}</small>
              </button>
            );
          })}
          <p className="wheelhint">{t('wheel.hint')}</p>
        </div>
      )}
      {s.mode === 'list' && (
        <div ref={box} className="wheellist" role="dialog" aria-label={t(GROUP_TITLE[s.group])} style={{ left: Math.max(8, Math.min(innerWidth - 428, s.x - 210)), top: Math.max(8, Math.min(innerHeight - 440, s.y - R)) }} onKeyDown={listKey}>
          <div className="wlhead">
            <button type="button" className="ib" aria-label={t('wheel.back')} onClick={toRing}><Icon name="back" /></button>
            <Icon name={GROUP_ICON[s.group]} size={20} color={GROUP_TINT[s.group]} />
            <b className="hd">{t(GROUP_TITLE[s.group])}</b>
            <small>{t('wheel.count', { n: counts[s.group] })}</small>
          </div>
          <label className="wlsearch">
            <Icon name="search" size={15} />
            <input ref={field} value={s.query} placeholder={t('wheel.search')} aria-label={t('wheel.search')} onChange={(e) => useWheel.setState({ query: e.target.value, at: 0 })} />
          </label>
          {s.recording && <Recorder title={title} done={(path) => put(path, true)} cancel={() => useWheel.setState({ recording: false })} />}
          <div className="wllist" role="listbox" aria-label={t(GROUP_TITLE[s.group])}>
            {notes && (
              <div role="option" aria-selected={s.at === 0} className="menurow recrow" onPointerMove={() => s.at !== 0 && useWheel.setState({ at: 0 })} onClick={() => choose(0)}>
                <Icon name="rec" size={16} color="var(--warn)" />
                <span className="name">{t('rec.new')}</span>
                <small>{t('rec.newHint')}</small>
              </div>
            )}
            {items.map((f, k) => {
              const me = notes ? k + 1 : k;
              return (
                <div key={f.path} role="option" aria-selected={s.at === me} className="menurow" data-path={f.path} onPointerMove={() => s.at !== me && useWheel.setState({ at: me })} onClick={() => choose(me)}>
                  <Look f={f} />
                  <span className="name">{f.name}</span>
                  <small>{f.detail}</small>
                  {SOUND_GROUPS.includes(f.group) && <Listen path={f.path} />}
                </div>
              );
            })}
            {!items.length && !notes && <p className="none">{t(s.query ? 'find.nothing' : 'wheel.empty')}</p>}
          </div>
          <div className="menufoot">{t('wheel.keys')}</div>
        </div>
      )}
    </div>
  );
}
