import { open as ask } from '@tauri-apps/plugin-dialog';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointer, type ReactNode } from 'react';
import { api } from '../core/api';
import type { Doc } from '../core/docs';
import { schemeName, seriesOf, type GNode } from '../core/graph';
import { tr, useT } from '../core/i18n';
import { findLine, flat, flushLines, typeLine, useLines, type Line } from '../core/lines';
import { addLine, bringTo, eraseLine, movePin, openPicker, pinPaths, setFps, setPeek, sharedWith, splitLine, toSlot, unpin, type Spot } from '../core/node';
import { shelf, soundKind, type Item, type Pins, type Shelf, type Slot } from '../core/pins';
import { clock, lengthOf, playSound, seekSound, usePlayer } from '../core/player';
import { openScript, showNode, startNode, useSchemes, type Place } from '../core/schemes';
import { DEFAULTS, RANGES, useSetting, useSettings } from '../core/settings';
import { fail, openFile, reveal, useApp, type MenuItem } from '../core/store';
import { dirOf, extOf, nameOf, stemOf } from '../core/tree';
import { findCard, openCard, useWorld } from '../core/world';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/kit';
import { CardLink } from './CardTip';
import { useSheet } from './Editor';
import { Title, Trouble } from './DocParts';
import { BoardPlayer, openLight, Thumb, useUrl } from './Media';
import { Mentions } from './Inline';
import { Recorder } from './Recorder';
import { soundGroup } from '../core/find';
import { Gallery } from './Frames';

const TINT: Record<Slot, string> = { refs: 'var(--ref)', boards: 'var(--brd)', lines: 'var(--say)', sounds: 'var(--aud)', cards: 'var(--world)' };
type FileSlot = Exclude<Slot, 'lines' | 'cards'>;
const FILES: Record<FileSlot, string[]> = {
  refs: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'avif', 'mp4', 'webm', 'mov', 'm4v'],
  boards: ['mp4', 'webm', 'mov', 'm4v', 'gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'svg', 'avif'],
  sounds: ['wav', 'mp3', 'ogg', 'flac', 'm4a', 'aac', 'opus'],
};

const NONE: Shelf = { refs: [], boards: [], sounds: [] };
/** Материалы ноды вместе с файлами, которые лежат прямо в её папке. */
export function useShelf(node: { path: string; pins: Pins } | undefined): Shelf {
  const entries = useApp((s) => s.entries), tree = useApp((s) => s.tree), places = useSchemes((s) => s.places);
  return useMemo(() => (node ? shelf(node, entries, tree, (p) => places.has(p)) : NONE), [node, entries, tree, places]);
}

export const showMenu = (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]) => {
  e.preventDefault();
  e.stopPropagation();
  useApp.setState({ menu: { x: e.clientX, y: e.clientY, items } });
};
function fileItems(at: Spot, slot: FileSlot, item: Item): MenuItem[] {
  const t = tr();
  const out: MenuItem[] = [];
  if (!item.missing) {
    out.push({ name: t('node.tab'), run: () => openFile(item.path, { pin: true }) }, { name: t('tabs.inTree'), run: () => { reveal(item.path); useSettings.getState().set({ treeOpen: true }); useApp.setState({ picked: [item.path] }); } });
    out.push({ name: t('tree.reveal'), run: () => void api.reveal(item.path).catch(fail) });
  }
  if (!item.own && slot !== 'sounds' && at.place) { const to = slot === 'refs' ? 'boards' : 'refs'; if (!item.missing && extOf(item.path)) out.push({ name: t(slot === 'refs' ? 'node.toBoards' : 'node.toRefs'), line: true, run: () => void toSlot(at, slot, to, item.pin) }); }
  out.push({ name: t(item.own ? 'node.toTrash' : 'node.unpin'), danger: item.own, line: out.length > 0, run: () => void unpin(at, slot, item) });
  return out;
}

/** Перестановка мышью внутри раздела. Двигать можно только закреплённое: у лежащего в папке порядок задаёт имя. */
export function useSort(count: number, done: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);
  const grab = (e: ReactPointer<HTMLElement>, from: number) => {
    if (e.button !== 0 || from >= count || (e.target as HTMLElement).closest('textarea, .unpin, input, select')) return;
    const list = e.currentTarget.closest('[data-list]');
    const start = { x: e.clientX, y: e.clientY };
    let now: { from: number; to: number } | null = null;
    const go = (m: PointerEvent) => {
      if (!now && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 7) return;
      const hit = document.elementFromPoint(m.clientX, m.clientY)?.closest<HTMLElement>('[data-i]');
      const to = hit && list?.contains(hit) ? Number(hit.dataset.i) : (now?.to ?? from);
      now = { from, to: Math.min(to, count - 1) };
      setDrag(now);
    };
    const end = (drop: boolean) => {
      removeEventListener('pointermove', go);
      removeEventListener('pointerup', up);
      removeEventListener('keydown', esc, true);
      setDrag(null);
      if (!now) return;
      // Отпускание после переноса не должно открыть картинку.
      const eat = (c: MouseEvent) => { c.stopPropagation(); c.preventDefault(); };
      addEventListener('click', eat, true);
      setTimeout(() => removeEventListener('click', eat, true), 0);
      if (drop && now.to !== from) done(from, now.to);
    };
    const up = () => end(true);
    const esc = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); end(false); } };
    addEventListener('pointermove', go);
    addEventListener('pointerup', up);
    addEventListener('keydown', esc, true);
  };
  const look = (i: number) => (!drag ? '' : i === drag.from ? 'held' : i === drag.to ? (drag.to > drag.from ? 'after' : 'before') : '');
  return { grab, look };
}

/** Раздел ноды или карточки: заголовок, кнопка «Добавить» и место, куда можно бросить файл. */
export function Part({ at, slot, children, fold }: { at: Spot; slot: Exclude<Slot, 'cards'>; children: ReactNode; fold?: { open: boolean; set: (v: boolean) => void } }) {
  const t = useT();
  const over = useApp((s) => s.pinOver?.node === at.path && s.pinOver.slot === slot);
  // У карточки это просто видео, а раскадровки бывают у сцен.
  const name = t(slot === 'boards' && !at.place ? 'card.video' : `node.${slot}`);
  const pickFiles = async (directory: boolean) => {
    if (slot === 'lines') return;
    const got = await ask(directory ? { directory: true, title: t('node.framesFolder') } : { multiple: true, title: t('node.add'), filters: [{ name, extensions: FILES[slot] }] }).catch(() => null);
    const list = Array.isArray(got) ? got : got ? [got] : [];
    if (list.length) await bringTo(at, list, slot);
  };
  const add = (el: HTMLElement) => {
    if (slot === 'lines') return openPicker(at, slot);
    const r = el.getBoundingClientRect();
    useApp.setState({
      menu: {
        x: r.left, y: r.bottom + 4,
        items: [
          { name: t('node.fromProject'), run: () => openPicker(at, slot) },
          { name: t('node.fromComputer'), run: () => void pickFiles(false) },
          ...(slot === 'boards' && at.place ? [{ name: t('node.framesFolder'), run: () => void pickFiles(true) }] : []),
        ],
      },
    });
  };
  return (
    <section className={`part ${over ? 'over' : ''}`} data-slot={slot} aria-label={name}>
      <header><h2 className="hd" style={at.place && { color: TINT[slot] }}>{fold ? <button type="button" aria-expanded={fold.open} onClick={() => fold.set(!fold.open)}>{name}<Icon name="caret" size={11} width={2.6} turn={fold.open ? 90 : 0} /></button> : name}</h2><button type="button" className="btn small" onClick={(e) => add(e.currentTarget)}>{t(slot === 'lines' ? 'node.fromCatalog' : 'node.add')}</button></header>
      {fold?.open !== false && children}
    </section>
  );
}

export const Cross = ({ label, run }: { label: string; run: () => void }) => (
  <button type="button" className="unpin" aria-label={label} title={label} onClick={(e) => { e.stopPropagation(); run(); }}><Icon name="close" size={13} width={2.4} /></button>
);

/** Референсы. С `fit` столбцов столько, сколько влезает картинок такой ширины (от 2 до 4). */
export function Refs({ at, items, cols = 2, fit }: { at: Spot; items: Item[]; cols?: number; fit?: number }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [fitted, setFitted] = useState(cols);
  const any = items.length > 0;
  useLayoutEffect(() => {
    const el = box.current;
    if (!fit || !el) return;
    const count = () => { setFitted(Math.min(4, Math.max(2, Math.floor((el.clientWidth + 8) / (fit + 8))))); };
    count();
    const watch = new ResizeObserver(count);
    watch.observe(el);
    return () => watch.disconnect();
  }, [fit, any]);
  const columns = fit ? fitted : cols;
  const sort = useSort(items.filter((x) => !x.own).length, (a, b) => void movePin(at, 'refs', a, b));
  const seen = items.filter((x) => !x.missing);
  const big = (x: Item) => openLight(seen.map((s) => ({ path: s.path })), seen.indexOf(x));
  // Столбцы наполняются по очереди: высота у картинок разная, а порядок читается слева направо.
  const tile = (x: Item, i: number) => (
    <figure key={x.pin} data-i={i} className={`tile ${sort.look(i)} ${x.missing ? 'lost' : ''}`} onPointerDown={(e) => sort.grab(e, i)} onContextMenu={(e) => showMenu(e, [...(x.missing ? [] : [{ name: t('node.big'), run: () => big(x) }]), ...fileItems(at, 'refs', x)])}>
      <button type="button" disabled={x.missing} onClick={() => big(x)} aria-label={nameOf(x.path)}>{x.missing ? <span className="nothumb">{t('node.missing')}</span> : <Thumb path={x.path} />}</button>
      <figcaption title={x.path}>{stemOf(x.path)}</figcaption>
      <Cross label={t(x.own ? 'node.toTrash' : 'node.unpin')} run={() => void unpin(at, 'refs', x)} />
    </figure>
  );
  return (
    <Part at={at} slot="refs">
      {any && <div ref={box} className="tiles" data-list="">{Array.from({ length: columns }, (_, col) => <div key={col}>{items.map((x, i) => (i % columns === col ? tile(x, i) : null))}</div>)}</div>}
      <p className="dropbox">{t('node.emptyRefs')}</p>
    </Part>
  );
}

export function Boards({ at, items, peek }: { at: Spot; items: Item[]; peek?: boolean }) {
  const t = useT();
  const open = useSetting('boardOpen');
  const [pin, setPin] = useState('');
  const now = items.find((x) => x.pin === pin) ?? items[0];
  const sort = useSort(items.filter((x) => !x.own).length, (a, b) => void movePin(at, 'boards', a, b));
  // Только что закреплённую раскадровку сразу показываем.
  const count = useRef(items.length);
  useEffect(() => { if (items.length > count.current) { setPin(items.filter((x) => !x.own).at(-1)?.pin ?? ''); useSettings.getState().set({ boardOpen: true }); } count.current = items.length; }, [items]);
  return (
    <Part at={at} slot="boards" fold={now && at.place && { open, set: (boardOpen) => useSettings.getState().set({ boardOpen }) }}>
      {!now && <p className="dropbox">{t(at.place ? 'node.emptyBoards' : 'card.emptyVideo')}</p>}
      {items.length > 1 && (
        <div className="boardtabs" data-list="" role="group" aria-label={t('node.boards')}>
          {items.map((x, i) => <button key={x.pin} type="button" data-i={i} className={sort.look(i)} aria-pressed={x === now} onPointerDown={(e) => sort.grab(e, i)} onClick={() => setPin(x.pin)} onContextMenu={(e) => showMenu(e, fileItems(at, 'boards', x))}>{stemOf(x.path)}</button>)}
        </div>
      )}
      {now && (
        <div className="boardnow" onContextMenu={(e) => showMenu(e, [...(now.missing ? [] : [{ name: t('node.big'), run: () => openLight(items.filter((x) => !x.missing).map((x) => ({ path: x.path, fps: x.fps })), items.filter((x) => !x.missing).indexOf(now)) }]), ...fileItems(at, 'boards', now)])}>
          {now.missing ? <p className="partnote">{t('node.missing')}: {nameOf(now.path)}</p> : <BoardPlayer key={now.path} path={now.path} fps={now.fps} setFps={now.own ? undefined : (v) => void setFps(at, now.pin, v)} strip />}
          <div className="boardfoot">
            {peek !== undefined && <button type="button" className="btn small toggle" aria-pressed={peek} onClick={() => void setPeek(at, !peek)}><Icon name="pin" size={14} />{t('node.peek')}</button>}
            {!now.missing && <IconButton icon="expand" size={16} label={t('node.big')} onClick={() => openLight([{ path: now.path, fps: now.fps }], 0)} />}
            <IconButton icon="close" size={16} label={t(now.own ? 'node.toTrash' : 'node.unpin')} onClick={() => void unpin(at, 'boards', now)} />
          </div>
        </div>
      )}
    </Part>
  );
}

/* Реплики */

/** Поле, которое растёт вместе с текстом. */
export function Grow({ value, onChange, label, placeholder, onEnter, onBlur, focus, className }: { value: string; onChange: (v: string) => void; label: string; placeholder?: string; onEnter: () => void; onBlur?: () => void; focus?: (el: HTMLTextAreaElement | null) => void; className?: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const fitIt = () => { el.style.height = '0'; el.style.height = `${el.scrollHeight}px`; };
    fitIt();
    // Ширина столбца меняется вместе с окном, и строк становится больше или меньше.
    let last = el.clientWidth;
    const watch = new ResizeObserver(() => { if (el.clientWidth !== last) { last = el.clientWidth; fitIt(); } });
    watch.observe(el);
    return () => watch.disconnect();
  }, [value]);
  return (
    <textarea
      ref={(el) => { box.current = el; focus?.(el); }} className={className} rows={1} value={value} aria-label={label} placeholder={placeholder} spellCheck={useSetting('spell')}
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ' '))} onBlur={onBlur}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onEnter(); } if (e.key === 'Escape') e.currentTarget.blur(); }}
    />
  );
}

function Reply({ at, pin, line, i, total, sort }: { at: Spot; pin: string; line: Line; i: number; total: number; sort: ReturnType<typeof useSort> }) {
  const t = useT();
  const [text, setText] = useState(line.text);
  const typing = useRef(false);
  useEffect(() => { if (!typing.current) setText(line.text); }, [line.text]);
  useSchemes((s) => s.all);
  const shared = sharedWith(line, at.place!.id);
  const items: MenuItem[] = [
    ...(i > 0 ? [{ name: t('node.lineUp'), run: () => void movePin(at, 'lines', i, i - 1) }] : []),
    ...(i < total - 1 ? [{ name: t('node.lineDown'), run: () => void movePin(at, 'lines', i, i + 1) }] : []),
    { name: t('node.lineFile'), run: () => openFile(line.file, { pin: true, line: line.row + 1 }) },
    ...(shared ? [{ name: t('node.lineSplit'), line: true, run: () => void splitLine(at, pin, line) }] : []),
    { name: t('node.unpin'), line: true, run: () => void unpin(at, 'lines', { pin, path: line.file, own: false }, line.who) },
    ...(shared ? [] : [{ name: t('node.lineErase'), danger: true, run: () => void eraseLine(at, pin, line) }]),
  ];
  return (
    <div className={`reply ${sort.look(i)}`} data-i={i} onPointerDown={(e) => sort.grab(e, i)} onContextMenu={(e) => { if (!(e.target as HTMLElement).closest('textarea')) showMenu(e, items); }}>
      <div className="who"><b>{line.who}</b>{shared > 0 && <small>{t.n('node.shared', shared)}</small>}
        <button type="button" className="unpin" aria-label={t('node.lineMenu')} title={t('node.lineMenu')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, items); }}><Icon name="dots" size={15} width={2.6} /></button>
      </div>
      <Grow
        value={text} label={t('node.lineText')} onEnter={() => (document.activeElement as HTMLElement).blur()}
        onChange={(v) => { typing.current = true; setText(v); if (flat(v)) typeLine(line, v, fail); }}
        onBlur={() => { typing.current = false; if (!flat(text)) setText(line.text); else void flushLines().catch(fail); }}
      />
    </div>
  );
}

function Lines({ at, pins }: { at: Spot; pins: string[] }) {
  const t = useT();
  const { list, people } = useLines();
  const [who, setWho] = useState('');
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [mark, setMark] = useState(0);
  const whoBox = useRef<HTMLInputElement>(null);
  const textBox = useRef<HTMLTextAreaElement | null>(null);
  const sort = useSort(pins.length, (a, b) => void movePin(at, 'lines', a, b));
  const fits = people.filter((p) => p.toLowerCase().includes(who.trim().toLowerCase()) && p !== who.trim()).slice(0, 8);
  const choose = (name: string) => { setWho(name); setOpen(false); textBox.current?.focus(); };
  const add = async () => {
    if (!who.trim()) return whoBox.current?.focus();
    if (!flat(text)) return textBox.current?.focus();
    if (await addLine(at, who, text)) { setText(''); textBox.current?.focus(); }
  };
  return (
    <Part at={at} slot="lines">
      {pins.length === 0 && <p className="partnote">{t('node.emptyLines')}</p>}
      <div data-list="">
        {pins.map((pin, i) => {
          const line = findLine(pin, list);
          return line ? <Reply key={pin} at={at} pin={pin} line={line} i={i} total={pins.length} sort={sort} /> : (
            <div key={pin} className="reply lost" data-i={i}>{t('node.lineMissing')}<Cross label={t('node.unpin')} run={() => void unpin(at, 'lines', { pin, path: pin, own: false }, t('node.lines'))} /></div>
          );
        })}
      </div>
      <div className="addline">
        <div className="whobox">
          <input
            ref={whoBox} value={who} placeholder={t('node.who')} aria-label={t('node.who')} spellCheck={false} role="combobox" aria-expanded={open && fits.length > 0} maxLength={60}
            onChange={(e) => { setWho(e.target.value); setOpen(true); setMark(0); }} onFocus={() => { setOpen(true); setMark(0); }} onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setMark((m) => (m + (e.key === 'ArrowDown' ? 1 : -1) + fits.length) % (fits.length || 1)); }
              if (e.key === 'Enter') { e.preventDefault(); choose(open && fits[mark] && !people.includes(who.trim()) ? fits[mark] : who.trim()); }
              if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); }
            }}
          />
          {open && fits.length > 0 && <div className="wholist" role="listbox">{fits.map((p, k) => <button key={p} type="button" role="option" aria-selected={k === mark} tabIndex={-1} onMouseDown={(e) => { e.preventDefault(); choose(p); }}>{p}</button>)}</div>}
        </div>
        <Grow value={text} label={t('node.lineText')} placeholder={t('node.linePlace')} onChange={setText} onEnter={() => void add()} focus={(el) => { textBox.current = el; }} />
        <button type="button" className="btn small" disabled={!flat(text) || !who.trim()} onClick={() => void add()}>{t('node.addLine')}</button>
      </div>
    </Part>
  );
}

/* Звук */

function Sound({ at, item, i, sort }: { at: Spot; item: Item; i: number; sort: ReturnType<typeof useSort> }) {
  const t = useT();
  const url = useUrl(item.path);
  const [len, setLen] = useState<number | null>(null);
  const now = usePlayer((s) => (s.path === item.path ? s : null));
  const bad = usePlayer((s) => s.bad === item.path);
  useEffect(() => { let here = true; if (url && !item.missing) void lengthOf(url).then((v) => here && setLen(v)); return () => { here = false; }; }, [url, item.missing]);
  const all = now?.len || len || 0;
  const about = item.missing ? t('node.missing') : bad ? t('node.badSound') : [soundKind(item.path), all ? (now && (now.playing || now.at > 0) ? `${clock(now.at)} / ${clock(all)}` : clock(all)) : ''].filter(Boolean).join(', ');
  return (
    <div className={`soundrow ${sort.look(i)} ${item.missing ? 'lost' : ''}`} data-i={i} onPointerDown={(e) => sort.grab(e, i)} onContextMenu={(e) => showMenu(e, fileItems(at, 'sounds', item))}>
      <button type="button" className="play" disabled={item.missing} aria-label={t(now?.playing ? 'node.pause' : 'node.play')} onClick={() => playSound(item.path, url)}><Icon name={now?.playing ? 'pause' : 'play'} size={15} width={now?.playing ? 3 : 2} /></button>
      <div><span title={item.path}>{stemOf(item.path)}</span><small className={bad || item.missing ? 'bad' : ''}>{about}</small>
        {now && all > 0 && <button type="button" className="track" aria-label={t('node.seek')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seekSound((e.clientX - r.left) / r.width); }}><i style={{ width: `${(now.at / all) * 100}%` }} /></button>}
      </div>
      <Cross label={t(item.own ? 'node.toTrash' : 'node.unpin')} run={() => void unpin(at, 'sounds', item)} />
    </div>
  );
}
export function Sounds({ at, items }: { at: Spot; items: Item[] }) {
  const t = useT();
  const sort = useSort(items.filter((x) => !x.own).length, (a, b) => void movePin(at, 'sounds', a, b));
  const [recording, setRecording] = useState(false);
  // Основная озвучка и звуки отдельно, аудиозаметки (черновой голос, заметки к сцене) — отдельно.
  const rows = items.map((x, i) => ({ x, i }));
  const main = rows.filter(({ x }) => soundGroup(x.path) !== 'notes');
  const notes = rows.filter(({ x }) => soundGroup(x.path) === 'notes');
  return (
    <Part at={at} slot="sounds">
      {main.length ? <div data-list="">{main.map(({ x, i }) => <Sound key={x.pin} at={at} item={x} i={i} sort={sort} />)}</div> : <p className="dropbox">{t('node.emptySounds')}</p>}
      <div className="notesbar">
        <h3>{t('insert.notes')}</h3>
        {!recording && <button type="button" className="btn small" aria-label={t('rec.record')} title={t('rec.record')} onClick={() => setRecording(true)}><Icon name="rec" size={12} color="var(--warn)" />{t('rec.short')}</button>}
      </div>
      {recording && <Recorder title={at.name} done={(path) => { setRecording(false); void pinPaths(at, [path], 'sounds'); }} cancel={() => setRecording(false)} />}
      {notes.length > 0 && <div data-list="">{notes.map(({ x, i }) => <Sound key={x.pin} at={at} item={x} i={i} sort={sort} />)}</div>}
      {!notes.length && !recording && <p className="partnote">{t('rec.hint')}</p>}
    </Part>
  );
}

/** Кто и что участвует в сцене: карточки мира. */
function Cast({ at, pins }: { at: Spot; pins: string[] }) {
  const t = useT();
  const cards = useWorld((s) => s.all);
  const over = useApp((s) => s.pinOver?.node === at.path && s.pinOver.slot === 'cards');
  const sort = useSort(pins.length, (a, b) => void movePin(at, 'cards', a, b));
  return (
    <div className={`cast ${over ? 'over' : ''}`} data-slot="cards" data-list="" role="group" aria-label={t('node.cards')}>
      <span className="mu">{t('node.cards')}</span>
      {pins.map((pin, i) => {
        const card = findCard(pin, cards);
        const drop = () => void unpin(at, 'cards', { pin, path: pin, own: false }, card?.name ?? nameOf(pin));
        const menu = [...(card ? [{ name: t('card.open'), run: () => openCard(card.path) }] : []), { name: t('node.unpin'), line: !!card, run: drop }];
        return (
          <span key={pin} data-i={i} className={sort.look(i)} onPointerDown={(e) => sort.grab(e, i)} onContextMenu={(e) => showMenu(e, menu)}>
            {card ? <CardLink card={card} /> : <button type="button" className="cardlink lost" title={pin} onClick={(e) => showMenu(e, menu)}>{nameOf(pin)}: {t('node.missing').toLowerCase()}</button>}
          </span>
        );
      })}
      <button type="button" className="btn small" aria-label={t('node.addCard')} title={t('node.addCard')} onClick={() => openPicker(at, 'cards')}><Icon name="plus" size={13} width={2.2} />{!pins.length && t('node.addCard')}</button>
    </div>
  );
}

/** Перетаскиваемая граница между колонками папки ноды. Двойной щелчок возвращает ширину по умолчанию. */
function Split({ edge, width, set, reset }: { edge: 'left' | 'right'; width: number; set: (w: number) => void; reset: () => void }) {
  const t = useT();
  const grab = useRef<{ x: number; w: number } | null>(null);
  const sign = edge === 'left' ? 1 : -1;
  return (
    <div
      role="separator" aria-orientation="vertical" aria-valuenow={width} tabIndex={0} title={t('node.split')} aria-label={t(edge === 'left' ? 'node.splitLeft' : 'node.splitRight')}
      className={`split ${edge}`} style={edge === 'left' ? { left: width - 4 } : { right: width - 4 }}
      onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); grab.current = { x: e.clientX, w: width }; }}
      onPointerMove={(e) => { const g = grab.current; if (g) set(g.w + sign * (e.clientX - g.x)); }}
      onPointerUp={() => { grab.current = null; }}
      onDoubleClick={reset}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        set(width + sign * (e.key === 'ArrowRight' ? 16 : -16));
      }}
    />
  );
}

/** Средней колонке со сценарием нужно место, поэтому боковые не растут за его счёт. */
const MIDDLE = 380;

/** Папка ноды: слева референсы, посередине раскадровка и сценарий, справа реплики и звук. */
export function NodePage({ doc, place, node }: { doc: Doc; place: Place; node: GNode }) {
  const t = useT();
  const path = dirOf(doc.path);
  const at = useMemo<Spot>(() => ({ place, path, name: place.name }), [place, path]);
  const scheme = useSchemes((s) => s.all.find((x) => x.path === place.scheme));
  const places = useSchemes((s) => s.places);
  const things = useShelf(node);
  const sides = useSetting('sides');
  const sheet = useSheet(doc);
  const grid = useRef<HTMLDivElement>(null);
  const left = useSetting('nodeLeft');
  const right = useSetting('nodeRight');
  const fit = (w: number, range: readonly [number, number, number], other: number) =>
    Math.round(Math.max(range[0], Math.min(range[1], w, (grid.current?.clientWidth ?? 2000) - other - MIDDLE)));
  const setLeft = (w: number) => useSettings.getState().set({ nodeLeft: fit(w, RANGES.nodeLeft, right) });
  const setRight = (w: number) => useSettings.getState().set({ nodeRight: fit(w, RANGES.nodeRight, left) });
  const kids = scheme?.nodes.filter((n) => n.parent === place.id).map((n) => ({ ...places.get(n.path)!, path: n.path })).sort((a, b) => a.num.localeCompare(b.num, 'ru', { numeric: true })) ?? [];
  const up = node.parent ? scheme?.nodes.find((n) => n.id === node.parent) : undefined;
  return (
    <div className="page nodepage" data-pin={path}>
      <Trouble doc={doc} />
      <header className="nodetop">
        <button type="button" className="btn small" onClick={() => showNode(place)}>{t('graph.back')}</button>
        <Title key={`${doc.path}${place.name}`} path={doc.path} place={place} />
        <button type="button" className="btn small toggle" aria-pressed={!sides} onClick={() => useSettings.getState().set({ sides: !sides })}>{t('node.textOnly')}</button>
        <div className="kin">
          <span className="mu">{seriesOf(place.scheme)}, {schemeName(place.scheme)}. {place.main ? t('graph.momentN', { n: place.num }) : t('graph.twigN', { n: place.num })}</span>
          {up && <button type="button" className="chip" title={t('node.up')} onClick={() => openScript(up.path)}><Icon name="back" size={12} turn={90} />{up.name}</button>}
          {kids.map((k) => <button key={k.id} type="button" className="chip" onClick={() => openScript(k.path)}>{k.num}. {k.name}</button>)}
          <button type="button" className="btn small" onClick={() => { showNode(place); startNode(place.scheme, place.id); }}>{t('graph.twig')}</button>
          <Cast at={at} pins={node.pins.cards} />
          <Mentions path={path} own={doc.path} />
        </div>
      </header>
      <div ref={grid} className={`nodegrid ${sides ? '' : 'alone'}`} style={{ '--nl': `${left}px`, '--nr': `${right}px` } as CSSProperties}>
        {sides && <aside className="left"><Refs at={at} items={things.refs} /></aside>}
        <div ref={sheet.scroll} className="scroll" onMouseDown={sheet.press}>
          {sides && <Boards key={path} at={at} items={things.boards} peek={node.pins.peek} />}
          <section className="part script"><header><h2 className="hd" style={{ color: 'var(--scr)' }}>{t('node.script')}</h2></header>
            <div className={sheet.className} style={sheet.style}><Gallery doc={doc.path} /><div ref={sheet.host} /></div>
          </section>
        </div>
        {sides && <aside className="right"><Lines key={path} at={at} pins={node.pins.lines} /><Sounds at={at} items={things.sounds} /></aside>}
        {sides && <Split edge="left" width={left} set={setLeft} reset={() => setLeft(DEFAULTS.nodeLeft)} />}
        {sides && <Split edge="right" width={right} set={setRight} reset={() => setRight(DEFAULTS.nodeRight)} />}
      </div>
    </div>
  );
}
