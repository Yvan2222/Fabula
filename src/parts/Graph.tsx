import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointer } from 'react';
import { api } from '../core/api';
import { arrange, bounds, edge, ghostNode, edges, family, fit, clampZoom, GRID, model, overlap, seriesOf, schemeName, TAB, targetAt, type Edge, type Item, type Model, type Point, type Scheme, type Target, type View } from '../core/graph';
import { useT } from '../core/i18n';
import {
  addLink, copyScheme, dropLink, editNode, finishDraft, moveNodes, openCatalog, openScript, redo, rehang, removeNodes, setOrder, startNode, swapMain, toggleRole, undo, useSchemes,
} from '../core/schemes';
import { shelf, type Shelf } from '../core/pins';
import { setting, useSetting } from '../core/settings';
import { fail, keepView, openFile, rename as renameFile, useApp, type MenuItem } from '../core/store';
import { Icon, type IconName } from '../ui/Icon';
import { newScheme } from './NewScheme';
import { Peek } from './Peek';

const round = (v: number) => Math.round(v * 10) / 10;
const snapTo = (v: number) => Math.round(v / GRID) * GRID;

/** Поля названия и подписи прямо на ноде. */
function Editor({ name, note, main, done, cancel }: { name: string; note: string; main: boolean; done: (name: string, note: string) => void; cancel: () => void }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [a, setA] = useState(name);
  const [b, setB] = useState(note);
  const over = useRef(false);
  useLayoutEffect(() => { box.current!.querySelector('input')!.select(); }, []);
  const finish = () => {
    if (over.current) return;
    if (!a.trim()) { over.current = true; return cancel(); }
    done(a, b);
  };
  return (
    <div
      ref={box} className="nodeedit" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) finish(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') { over.current = true; cancel(); }
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finish(); }
      }}
    >
      <input value={a} maxLength={160} onChange={(e) => setA(e.target.value)} placeholder={t(main ? 'graph.momentName' : 'graph.twigName')} aria-label={t('graph.name')} spellCheck={false} />
      <textarea value={b} maxLength={300} rows={main ? 3 : 1} onChange={(e) => setB(e.target.value)} placeholder={t('graph.notePlace')} aria-label={t('graph.note')} />
    </div>
  );
}

/** Кнопки вокруг поля не забирают у него клавиатуру. */
const keepFocus = (e: { target: EventTarget; preventDefault(): void }) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); };

/** Сколько у ноды материалов: референсы, раскадровки, реплики, звуки, карточки. */
const COUNTS: [string, IconName, string][] = [['refs', 'img', 'var(--ref)'], ['boards', 'film', 'var(--brd)'], ['lines', 'talk', 'var(--say)'], ['sounds', 'wave', 'var(--aud)'], ['cards', 'card', 'var(--world)']];
function Counts({ n, things }: { n: Item; things: Shelf | undefined }) {
  const t = useT();
  const all: Record<string, number> = { refs: things?.refs.length ?? 0, boards: things?.boards.length ?? 0, lines: n.pins.lines.length, sounds: things?.sounds.length ?? 0, cards: n.pins.cards.length };
  const list = COUNTS.filter(([k]) => all[k]);
  return list.length ? <span className="counts">{list.map(([k, icon, color]) => <span key={k} title={t(`node.${k}` as 'node.refs')}><Icon name={icon} size={14} color={color} width={2} />{all[k]}</span>)}</span> : null;
}

interface Drag { ids: string[]; dx: number; dy: number; target: Target }
interface Wire { from: string; to: Point; over: string | null }

export function Graph({ path }: { path: string }) {
  const scheme = useSchemes((s) => s.all.find((x) => x.path === path));
  return scheme ? <Field key={path} scheme={scheme} /> : <div className="page" />;
}

function Field({ scheme }: { scheme: Scheme }) {
  const t = useT();
  const { path } = scheme;
  const { sel, link, draft, edit, look } = useSchemes();
  const only = useSchemes((s) => !!s.only[path]);
  const stack = useSchemes((s) => s.stacks[path]);
  const [grid, shape, flow, counts, peekBy, wait] = [useSetting('grid'), useSetting('lines'), useSetting('flow'), useSetting('counts'), useSetting('peek'), useSetting('peekDelay')];
  const { entries, tree, menu: menuOpen, pinOver } = useApp();
  const places = useSchemes((s) => s.places);
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View | null>(() => useSchemes.getState().views[path] ?? null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [wire, setWire] = useState<Wire | null>(null);
  const [lasso, setLasso] = useState<{ a: Point; b: Point } | null>(null);
  /** Мини-обзор: сам закрывается, когда курсор уходит, а после щелчка по ноде остаётся. */
  const [peek, setPeek] = useState<{ id: string; pinned: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const peekSoon = (next: typeof peek, ms: number) => { clearTimeout(timer.current); timer.current = setTimeout(() => setPeek(next), ms); };
  const peekOff = () => { clearTimeout(timer.current); setPeek(null); };
  useEffect(() => { return () => { clearTimeout(timer.current); }; }, []);

  const base = useMemo(() => model(scheme), [scheme]);
  // Пока ноду тянут, линии идут за ней; место нового момента освобождается заранее.
  const m = useMemo<Model>(() => {
    if (!drag && !draft) return base;
    const items = new Map(base.items);
    if (drag) for (const id of drag.ids) { const n = items.get(id); if (n) items.set(id, { ...n, x: n.x + drag.dx, y: n.y + drag.dy }); }
    if (draft) for (const [id, [x, y]] of Object.entries(draft.room)) { const n = items.get(id); if (n) items.set(id, { ...n, x, y }); }
    return { ...base, items };
  }, [base, drag, draft]);
  const lines = useMemo(() => edges(m, shape, only), [m, shape, only]);
  const things = useMemo(() => new Map(scheme.nodes.map((n) => [n.id, shelf(n, entries, tree, (p) => places.has(p))])), [scheme, entries, tree, places]);
  const shown = useMemo(() => [...m.items.values()].filter((n) => n.main || !only), [m, only]);

  const live = useRef({ m, view, shown });
  live.current = { m, view, shown };

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    if (!document.activeElement?.closest('.tree, .veil')) el.focus({ preventScroll: true });
    return () => watch.disconnect();
  }, []);
  const v = view ?? (room.w ? fit(bounds(shown), room.w, room.h) : { x: 0, y: 0, z: 1 });
  // Вид «всё целиком» считаем один раз: иначе поле ездило бы вслед за каждой нодой.
  useLayoutEffect(() => { if (!view && room.w) setView(fit(bounds(shown), room.w, room.h)); }, [view, room, shown]);
  const change = useCallback((next: View) => { const r = { x: round(next.x), y: round(next.y), z: Math.round(next.z * 1000) / 1000 }; setView(r); keepView(path, r); }, [path]);

  const toField = useCallback((e: { clientX: number; clientY: number }): Point => {
    const r = box.current!.getBoundingClientRect();
    return [(e.clientX - r.left - v.x) / v.z, (e.clientY - r.top - v.y) / v.z];
  }, [v.x, v.y, v.z]);
  const zoomAt = useCallback((z: number, px = room.w / 2, py = room.h / 2) => {
    const to = clampZoom(z);
    change({ z: to, x: px - ((px - v.x) * to) / v.z, y: py - ((py - v.y) * to) / v.z });
  }, [change, room.w, room.h, v.x, v.y, v.z]);

  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest('textarea, .glance')) return;
      e.preventDefault();
      if (e.shiftKey) return change({ ...v, x: v.x - (e.deltaY || e.deltaX) });
      const r = el.getBoundingClientRect();
      const step = Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode ? 33 : 1)));
      zoomAt(v.z * Math.exp(-step * (e.ctrlKey ? 0.008 : 0.0016)), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [change, zoomAt, v]);

  // Просьба показать ноду: сдвигаем поле, только если её не видно.
  useEffect(() => {
    if (!look || !room.w) return;
    const n = live.current.m.items.get(look.id);
    useSchemes.setState({ look: null });
    if (!n) return;
    const x = n.x * v.z + v.x, y = n.y * v.z + v.y, w = n.w * v.z, h = n.h * v.z;
    if (look.center && (x < 0 || y < 0 || x + w > room.w || y + h > room.h)) return change({ z: v.z, x: room.w / 2 - (n.x + n.w / 2) * v.z, y: room.h / 2 - (n.y + n.h / 2) * v.z });
    const dx = x < 40 ? 40 - x : x + w > room.w - 40 ? room.w - 40 - x - w : 0;
    const dy = y < 40 ? 40 - y : y + h > room.h - 90 ? room.h - 90 - y - h : 0;
    if (dx || dy) change({ z: v.z, x: v.x + dx, y: v.y + dy });
  }, [look, room, v, change]);
  // Заготовка новой ноды тоже должна попасть на экран.
  useEffect(() => {
    if (!draft || !room.w) return;
    const x = draft.at[0] * v.z + v.x, y = draft.at[1] * v.z + v.y, w = 200 * v.z, h = 126 * v.z;
    const dx = x < 40 ? 40 - x : x + w > room.w - 40 ? room.w - 40 - x - w : 0;
    const dy = y < 40 ? 40 - y : y + h > room.h - 90 ? room.h - 90 - y - h : 0;
    if (dx || dy) change({ z: v.z, x: v.x + dx, y: v.y + dy });
    // Только когда заготовка появилась: дальше человек двигает поле сам.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const choose = (ids: string[]) => {
    useSchemes.setState({ sel: ids, link: null });
    const last = ids.at(-1) && base.items.get(ids.at(-1)!);
    useApp.setState({ picked: last ? [last.path] : [path] });
  };

  /* Мышь */

  /** Следит за мышью до отпускания кнопки. `move` получает сдвиг на экране, `end` узнаёт, двигали ли вообще. */
  const track = (e: ReactPointer, move: (ev: PointerEvent, dx: number, dy: number) => void, end: (ev: PointerEvent | null, moved: boolean) => void) => {
    const from = { x: e.clientX, y: e.clientY };
    let on = false;
    const go = (ev: PointerEvent) => {
      const dx = ev.clientX - from.x, dy = ev.clientY - from.y;
      if (!on && Math.hypot(dx, dy) < 4) return;
      on = true;
      move(ev, dx, dy);
    };
    const stop = (ev: PointerEvent | null) => {
      removeEventListener('pointermove', go);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', lost);
      removeEventListener('keydown', esc, true);
      end(ev, on);
    };
    const up = (ev: PointerEvent) => stop(ev);
    const lost = () => stop(null);
    const esc = (k: globalThis.KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); k.preventDefault(); stop(null); } };
    addEventListener('pointermove', go);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', lost);
    addEventListener('keydown', esc, true);
  };

  const pan = (e: ReactPointer) => {
    const start = v;
    if (!peek?.pinned || e.button === 0) peekOff();
    box.current!.classList.add('panning');
    track(e, (_, dx, dy) => change({ z: start.z, x: start.x + dx, y: start.y + dy }), (_, moved) => {
      box.current?.classList.remove('panning');
      if (!moved && e.button === 0) choose([]);
    });
  };

  const pressField = (e: ReactPointer) => {
    if (e.button === 2) return;
    box.current!.focus({ preventScroll: true });
    if (e.button === 0 && e.shiftKey) {
      const a = toField(e);
      const keep = sel;
      return track(e, (ev) => {
        const b = toField(ev);
        setLasso({ a, b });
        const zone = { x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(a[0] - b[0]), h: Math.abs(a[1] - b[1]) };
        const hit = live.current.shown.filter((n) => overlap(zone, n)).map((n) => n.id);
        useSchemes.setState({ sel: [...new Set([...(e.ctrlKey ? keep : []), ...hit])], link: null });
      }, () => setLasso(null));
    }
    pan(e);
  };

  const pressNode = (e: ReactPointer, n: Item) => {
    if (e.button === 2) return;
    e.stopPropagation();
    if (e.button === 1) return pan(e);
    clearTimeout(timer.current);
    box.current!.focus({ preventScroll: true });
    const was = sel.includes(n.id);
    const next = e.ctrlKey || e.shiftKey ? (was ? sel.filter((x) => x !== n.id) : [...sel, n.id]) : was ? sel : [n.id];
    choose(next);
    if (!next.includes(n.id)) return;
    const carry = setting().carry !== e.altKey;
    const ids = [...new Set(next.flatMap((id) => (carry ? family(base, id) : [id])))];
    const alone = next.length === 1;
    let last: Drag | null = null;
    track(e, (ev, dx, dy) => {
      let [x, y] = [dx / v.z, dy / v.z];
      if (setting().snap !== ev.ctrlKey) { x = snapTo(n.x + x) - n.x; y = snapTo(n.y + y) - n.y; }
      const at = alone ? targetAt(base, n.id, toField(ev), setting().lines, only) : null;
      last = { ids, dx: x, dy: y, target: at };
      if (peek) setPeek(null);
      setDrag(last);
    }, (ev, moved) => {
      setDrag(null);
      if (!moved) { if (!e.ctrlKey && !e.shiftKey) { choose([n.id]); if (peekBy !== 'off') peekSoon({ id: n.id, pinned: true }, peek?.id === n.id ? 0 : 220); } else setPeek(null); return; }
      if (!ev || !last) return;
      const { target, dx, dy } = last;
      if (target?.kind === 'into') return void rehang(path, n.id, { into: target.id });
      if (target?.kind === 'line') return void rehang(path, n.id, { after: target.after });
      void moveNodes(path, Object.fromEntries(ids.map((id) => { const i = base.items.get(id)!; return [id, [round(i.x + dx), round(i.y + dy)] as Point]; })));
    });
  };

  const pullWire = (e: ReactPointer, n: Item) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    let last: Wire | null = null;
    peekOff();
    track(e, (ev) => {
      const to = toField(ev);
      const hit = live.current.shown.find((k) => k.id !== n.id && to[0] >= k.x && to[0] <= k.x + k.w && to[1] >= k.y && to[1] <= k.y + k.h);
      last = { from: n.id, to, over: hit?.id ?? null };
      setWire(last);
    }, (ev, moved) => {
      setWire(null);
      if (!moved) return startNode(path, n.id);
      if (!ev || !last) return;
      if (last.over) void addLink(path, n.id, last.over);
      else startNode(path, n.id, { at: [round(last.to[0] - 85), round(last.to[1] - TAB)] });
    });
  };

  /* Меню */

  const open = (n: Item) => openScript(n.path);
  const keys = setting().keys;
  const nodeMenu = (n: Item): MenuItem[] => {
    const many = sel.includes(n.id) && sel.length > 1 ? sel : null;
    if (many) return [{ name: t.n('tree.deleteMany', many.length), danger: true, keys: t('key.Delete'), run: () => void removeNodes(path, many) }];
    const i = base.mains.indexOf(n.id);
    const list: MenuItem[] = [
      { name: t('node.openFolder'), keys: 'Enter', run: () => open(n) },
      { name: t('graph.twig'), keys: keys.twig, run: () => startNode(path, n.id) },
    ];
    if (n.main) {
      list.push({ name: t('graph.after'), keys: keys.moment, run: () => startNode(path, null, { after: n.id }) });
      if (i > 0) list.push({ name: t('graph.earlier'), line: true, run: () => void swapMain(path, n.id, -1) });
      if (i < base.mains.length - 1) list.push({ name: t('graph.later'), line: i === 0, run: () => void swapMain(path, n.id, 1) });
    }
    if (!n.main || base.mains.length > 1) list.push({ name: t(n.main ? 'graph.toTwig' : 'graph.toMain'), line: !n.main, run: () => void toggleRole(path, n.id) });
    list.push(
      { name: t('graph.edit'), keys: keys.rename, line: true, run: () => useSchemes.setState({ edit: n.id }) },
      { name: t('tree.reveal'), run: () => void api.reveal(n.path).catch(fail) },
      { name: t('tree.delete'), keys: t('key.Delete'), danger: true, line: true, run: () => void removeNodes(path, [n.id]) },
    );
    return list;
  };
  const tidy = () => void setOrder(path, (mm, l) => (mm.mains.length ? { ...l, at: { ...l.at, ...arrange(mm, room) } } : null)).then(() => setView(null));
  const showAll = () => change(fit(bounds(shown), room.w, room.h));
  const fieldMenu = (e: { clientX: number; clientY: number }): MenuItem[] => {
    const at = toField(e);
    return [
      { name: t('graph.moment'), keys: keys.moment, run: () => startNode(path, null, { at: [round(at[0] - 100), round(at[1] - 20)] }) },
      { name: t('graph.fit'), keys: '0', line: true, run: showAll },
      { name: t('graph.arrange'), run: tidy },
      { name: t('graph.selectAll'), keys: 'Ctrl+A', run: () => choose(shown.map((n) => n.id)) },
    ];
  };
  const menu = (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[]) => {
    e.preventDefault();
    e.stopPropagation();
    useApp.setState({ menu: { x: e.clientX, y: e.clientY, items } });
  };

  /* Клавиатура. Буквы и отмену разбирает App: их можно переназначить. */

  const press = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const n = base.items.get(sel.at(-1) ?? '');
    const row = n ? (n.parent ? base.items.get(n.parent)!.kids : base.mains) : base.mains;
    const step = (by: number) => { const id = n ? row[row.indexOf(n.id) + by] : row[0]; if (id) { choose([id]); useSchemes.setState((s) => ({ look: { id, n: (s.look?.n ?? 0) + 1, center: false } })); } };
    const jump = (id: string | null | undefined) => { if (id) { choose([id]); useSchemes.setState((s) => ({ look: { id, n: (s.look?.n ?? 0) + 1, center: false } })); } };
    switch (e.key) {
      case 'ArrowRight': step(1); break;
      case 'ArrowLeft': step(-1); break;
      case 'ArrowDown': if (n && !only) jump(n.kids[0]); else if (!n) step(0); break;
      case 'ArrowUp': jump(n?.parent); break;
      case 'Enter': if (n) open(n); break;
      case 'Delete': case 'Backspace': if (link) void dropLink(path, link); else if (sel.length) void removeNodes(path, sel); break;
      case 'Escape': peekOff(); choose([]); break;
      case ' ': if (n) { if (peek?.id === n.id) peekOff(); else { clearTimeout(timer.current); setPeek({ id: n.id, pinned: true }); } } break;
      case 'a': case 'ф': if (!e.ctrlKey) return; choose(shown.map((x) => x.id)); break;
      case '0': showAll(); break;
      case '+': case '=': zoomAt(v.z * 1.2); break;
      case '-': zoomAt(v.z / 1.2); break;
      default: return;
    }
    e.preventDefault();
  };

  // Обзор уступает место всему, что требует поля: новой ноде, правке названия, меню, выделению рамкой.
  const quiet = !!(drag || wire || draft || edit || lasso || menuOpen);
  useEffect(() => { if (quiet) { clearTimeout(timer.current); setPeek(null); } }, [quiet]);
  useEffect(() => { setPeek((p) => (p?.pinned && (sel.length !== 1 || sel[0] !== p.id) ? null : p)); }, [sel]);
  const hover = (n: Item, on: boolean, e: ReactPointer) => {
    if (peekBy !== 'hover' || peek?.pinned || quiet || e.buttons) return;
    if (on) peekSoon({ id: n.id, pinned: false }, peek ? 130 : wait); else peekSoon(null, peek ? 240 : 0);
  };
  const peeked = peek && !quiet ? m.items.get(peek.id) : undefined;

  const one = sel.length === 1 && !drag && !draft && !edit && !wire ? m.items.get(sel[0]!) : undefined;
  const target = drag?.target;
  const size = GRID * v.z;
  const wired = wire && m.items.get(wire.from);
  const ghost: Item | null = draft
    ? ghostNode(draft.at, draft.parent)
    : null;
  const ghostEdge = ghost && (draft!.parent ? m.items.get(draft!.parent) : draft!.after ? m.items.get(draft!.after) : undefined);

  const line = (e: Edge) => {
    const picked = link?.[0] === e.a && link[1] === e.b && e.kind === 'link';
    const hot = target?.kind === 'line' && e.kind === 'main' && target.after === e.a && target.before === e.b;
    return (
      <g key={`${e.kind}${e.a}${e.b}`} className={`edge ${e.kind} ${picked ? 'picked' : ''} ${hot ? 'hot' : ''}`}>
        {e.kind === 'link' && (
          <path d={e.d} className="grab" onPointerDown={(p) => { if (p.button) return; p.stopPropagation(); box.current!.focus({ preventScroll: true }); useSchemes.setState({ link: [e.a, e.b], sel: [] }); }}
            onContextMenu={(p) => { useSchemes.setState({ link: [e.a, e.b], sel: [] }); menu(p, [{ name: t('graph.dropLink'), keys: t('key.Delete'), danger: true, run: () => void dropLink(path, [e.a, e.b]) }]); }} />
        )}
        <path d={e.d} />{e.head && <path d={e.head} className="tip" />}
        {e.kind === 'main' && flow && <path d={e.d} className="flow" />}
      </g>
    );
  };

  const twigs = m.items.size - m.mains.length;
  /** Кнопки под нодой. Если там другие ноды или край поля, встают сверху, под её ветвями или внизу поля. */
  const barAt = (n: Item) => {
    const half = 190, tall = 36;
    const x = Math.max(half + 5, Math.min(room.w - half - 5, v.x + (n.x + n.w / 2) * v.z));
    const top = v.y + n.y * v.z, low = top + n.h * v.z;
    if (low < 0 || top > room.h || v.x + (n.x + n.w) * v.z < 0 || v.x + n.x * v.z > room.w) return null;
    const under = Math.max(...family(m, n.id).map((id) => { const k = m.items.get(id)!; return v.y + (k.y + k.h) * v.z; }));
    const free = (y: number) => {
      const zone = { x: (x - half - v.x) / v.z, y: (y - v.y) / v.z, w: (half * 2) / v.z, h: tall / v.z };
      return y >= 4 && y + tall <= room.h - 4 && !shown.some((k) => overlap(zone, k, 2));
    };
    return { left: x, top: [low + 14, top - tall - 8, under + 14, room.h - tall - 12].find(free) ?? (low + 14 + tall > room.h ? Math.max(8, top - tall - 8) : low + 14) };
  };
  const bar = one && peeked?.id !== one.id && barAt(one);
  /** Издалека мелкий текст не прочесть: остаются номер и крупное название. */
  const far = v.z < 0.5;
  return (
    <div className="page">
      <Bar path={path} only={only} stack={stack} />
      <div
        ref={box} className="graph" tabIndex={0} role="application" aria-label={t('graph.label', { name: schemeName(path) })} onKeyDown={press} onPointerDown={pressField}
        onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('.nodeedit')) e.preventDefault(); /* фокус остаётся у схемы, иначе её клавиши замолчат */ }} onContextMenu={(e) => menu(e, fieldMenu(e))}
        onDoubleClick={(e) => { if (e.target === e.currentTarget) { const at = toField(e); startNode(path, null, { at: [round(at[0] - 100), round(at[1] - 60)] }); } }}
        style={grid && v.z > 0.35 ? { backgroundImage: 'radial-gradient(circle, var(--ln) 1.3px, transparent 1.5px)', backgroundSize: `${size}px ${size}px`, backgroundPosition: `${v.x - size / 2}px ${v.y - size / 2}px` } : undefined}
      >
        <div className={`canvas ${far ? 'far' : ''}`} style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})`, visibility: room.w ? 'visible' : 'hidden' }}>
          <svg className="lines" width="1" height="1" aria-hidden="true">
            {lines.map(line)}
            {wired && wire && <path className="wire" d={`M${wired.x + wired.w} ${wired.y + wired.h}L${wire.to[0]} ${wire.to[1]}`} />}
            {ghost && ghostEdge && <g className={`edge ${ghost.main ? 'main' : 'twig'} soon`}><path d={edge(ghost.main ? 'main' : 'twig', ghostEdge, { ...ghost, parent: draft!.parent }, shape).d} /></g>}
          </svg>
          {shown.map((n) => (
            <div
              key={n.id} role="button" tabIndex={-1} aria-label={`${n.num}. ${n.name}`} data-node={n.id}
              className={`nd ${n.main ? 'main' : ''} ${sel.includes(n.id) ? 'picked' : ''} ${drag?.ids.includes(n.id) ? 'held' : ''} ${(target?.kind === 'into' && target.id === n.id) || wire?.over === n.id || pinOver?.node === n.path ? 'hot' : ''}`} data-pin={n.path}
              style={{ left: n.x, top: n.y, width: n.w, height: n.h }} onPointerDown={(e) => pressNode(e, n)} onPointerEnter={(e) => hover(n, true, e)} onPointerLeave={(e) => hover(n, false, e)}
              onDoubleClick={(e) => { e.stopPropagation(); if (setting().dbl === 'rename') useSchemes.setState({ edit: n.id }); else open(n); }}
              onContextMenu={(e) => { if (!sel.includes(n.id)) choose([n.id]); menu(e, nodeMenu(n)); }}
            >
              <span className="ear">{n.main && !far ? t('graph.momentN', { n: n.num }) : n.num}</span>
              <div className="nb">
                {edit === n.id ? (
                  <Editor name={n.name} note={n.note} main={n.main} cancel={() => { useSchemes.setState({ edit: null }); box.current?.focus(); }} done={(a, b) => void editNode(path, n.id, a, b).then(() => box.current?.focus())} />
                ) : (
                  <><b className="hd">{n.name}</b><p className={n.note ? '' : 'auto'}>{n.note || n.brief}</p>{counts && <Counts n={n} things={things.get(n.id)} />}</>
                )}
              </div>
              {!edit && <button type="button" className="port" tabIndex={-1} aria-label={t('graph.port')} title={t('graph.port')} onPointerDown={(e) => pullWire(e, n)} onDoubleClick={(e) => e.stopPropagation()} />}
            </div>
          ))}
          {ghost && (
            <div className={`nd soon ${ghost.main ? 'main' : ''}`} style={{ left: ghost.x, top: ghost.y, width: ghost.w, height: ghost.h }}>
              <span className="ear">{ghost.main ? t('graph.moment') : t('graph.twigNew')}</span>
              <div className="nb"><Editor key={`${draft!.parent}${draft!.after}${draft!.at}`} name="" note="" main={ghost.main} cancel={() => { useSchemes.setState({ draft: null }); box.current?.focus(); }} done={(a, b) => void finishDraft(path, a, b).then(() => box.current?.focus())} /></div>
            </div>
          )}
          {lasso && <div className="lasso" style={{ left: Math.min(lasso.a[0], lasso.b[0]), top: Math.min(lasso.a[1], lasso.b[1]), width: Math.abs(lasso.a[0] - lasso.b[0]), height: Math.abs(lasso.a[1] - lasso.b[1]), borderWidth: 1 / v.z }} />}
        </div>
        {one && bar && (
          <div className="nodebar" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} style={bar}>
            <button type="button" onClick={() => startNode(path, one.id)}>{t('graph.twig')}</button>
            {(!one.main || m.mains.length > 1) && <button type="button" onClick={() => void toggleRole(path, one.id)}>{t(one.main ? 'graph.toTwig' : 'graph.toMain')}</button>}
            <button type="button" className="go" onClick={() => open(one)}>{t('node.openFolder')}</button>
          </div>
        )}
        {peeked && (
          <Peek
            key={peeked.id} node={peeked} things={things.get(peeked.id) ?? { refs: [], boards: [], sounds: [] }} room={room} pinned={!!peek?.pinned}
            spot={{ x: v.x + peeked.x * v.z, y: v.y + peeked.y * v.z, w: peeked.w * v.z, h: peeked.h * v.z }}
            twig={() => { peekOff(); startNode(path, peeked.id); }} open={() => { peekOff(); open(peeked); }}
            role={!peeked.main || m.mains.length > 1 ? { name: t(peeked.main ? 'graph.toTwig' : 'graph.toMain'), run: () => { peekOff(); void toggleRole(path, peeked.id); } } : null}
            enter={() => clearTimeout(timer.current)} leave={() => { if (!peek?.pinned) peekSoon(null, 240); }}
          />
        )}
        {target && <div className="hint">{target.kind === 'into' ? t('graph.willTwig', { name: m.items.get(target.id)!.name }) : t('graph.willLine', { a: m.items.get(target.after)!.name, b: m.items.get(target.before)!.name })}</div>}
        {wire && <div className="hint">{wire.over ? t('graph.willLink', { name: m.items.get(wire.over)!.name }) : t('graph.willNew')}</div>}
        {!m.items.size && !draft && <div className="empty over"><h2 className="hd">{t('graph.empty')}</h2><p>{t('graph.emptyHint')}</p></div>}
      </div>
      <div className="graphfoot" onMouseDown={keepFocus}>
        <button type="button" className="btn main" title={keys.moment} onClick={() => startNode(path, null)}>{t('graph.moment')}</button>
        <div className="zoom">
          <button type="button" aria-label={t('view.smaller')} onClick={() => zoomAt(v.z / 1.2)}>−</button>
          <button type="button" className="pct" title={t('view.real')} onClick={() => zoomAt(1)}>{Math.round(v.z * 100)} %</button>
          <button type="button" aria-label={t('view.bigger')} onClick={() => zoomAt(v.z * 1.2)}>+</button>
          <button type="button" onClick={showAll}>{t('graph.fit')}</button>
          <button type="button" onClick={tidy}>{t('graph.arrange')}</button>
        </div>
        <ul className="legend" aria-label={t('graph.legend')}><li className="main">{t('graph.kindMain')}</li><li className="twig">{t('graph.kindTwig')}</li><li className="link">{t('graph.kindLink')}</li></ul>
      </div>
      <span className="sr" aria-live="polite">{t.n('count.moments', m.mains.length)}, {t.n('count.twigs', twigs)}</span>
    </div>
  );
}

/** Полоса над схемой: чей это сценарий, какая схема открыта, копия и новая. */
function Bar({ path, only, stack }: { path: string; only: boolean; stack?: { done: unknown[]; undone: unknown[] } }) {
  const t = useT();
  const all = useSchemes((s) => s.all);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(schemeName(path));
  useEffect(() => { setName(schemeName(path)); }, [path]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!list.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener('pointerdown', off, true);
    return () => removeEventListener('pointerdown', off, true);
  }, [open]);
  const apply = async () => { const next = name.trim(); if (!next || next === schemeName(path) || !(await renameFile(path, next))) setName(schemeName(path)); };
  const series = seriesOf(path);
  const sorted = [...all].sort((a, b) => Number(seriesOf(b.path) === series) - Number(seriesOf(a.path) === series) || a.path.localeCompare(b.path, 'ru', { numeric: true }));
  return (
    <div className="graphbar" ref={list} onMouseDown={keepFocus} onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <span className="mu">{t('graph.series')} <b>{series}</b></span>
      <div className="switcher">
        <button type="button" aria-label={t('graph.choose')} title={t('graph.choose')} aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="graph" size={17} color="var(--acc)" /><Icon name="down" size={11} width={2.4} /></button>
        <input value={name} aria-label={t('graph.schemeName')} spellCheck={false} onChange={(e) => setName(e.target.value)} onBlur={() => void apply()} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setName(schemeName(path)); }} />
        <button type="button" aria-label={t('graph.copy')} title={t('graph.copy')} onClick={() => void copyScheme(path)}><Icon name="copy" size={17} /></button>
        <button type="button" aria-label={t('graph.new')} title={t('graph.new')} onClick={() => newScheme(series)}><Icon name="plus" size={17} /></button>
      </div>
      <button type="button" className="btn" onClick={openCatalog}>{t('graph.all')}</button>
      <span className="gap" />
      <button type="button" className="ib" disabled={!stack?.done.length} aria-label={t('action.undo')} title={`${t('action.undo')}  ${setting().keys.undo}`} onClick={() => void undo(path)}><Icon name="undo" size={18} /></button>
      <button type="button" className="ib" disabled={!stack?.undone.length} aria-label={t('action.redo')} title={`${t('action.redo')}  ${setting().keys.redo}`} onClick={() => void redo(path)}><Icon name="redo" size={18} /></button>
      <button type="button" className="btn toggle" aria-pressed={only} onClick={() => useSchemes.setState((s) => ({ only: { ...s.only, [path]: !only } }))}>{t('graph.onlyMain')}</button>
      {open && (
        <div className="picker op">
          {sorted.map((s) => (
            <button key={s.path} type="button" aria-current={s.path === path} onClick={() => { setOpen(false); openFile(s.path, { pin: true }); }}><span>{schemeName(s.path)}</span><small>{seriesOf(s.path)}</small></button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Клавиши схемы, которые можно переназначить. `false`, если сейчас открыта не схема. */
export function graphAction(a: 'moment' | 'twig' | 'onlyMain' | 'undo' | 'redo' | 'rename'): boolean {
  const path = useApp.getState().active;
  const s = useSchemes.getState().all.find((x) => x.path === path);
  if (!s || !path) return false;
  const { sel } = useSchemes.getState();
  const id = sel.at(-1);
  const m = model(s);
  const n = id ? m.items.get(id) : undefined;
  if (a === 'undo') void undo(path);
  if (a === 'redo') void redo(path);
  if (a === 'onlyMain') useSchemes.setState((z) => ({ only: { ...z.only, [path]: !z.only[path] } }));
  if (a === 'twig' && n) startNode(path, n.id);
  if (a === 'rename' && n) useSchemes.setState({ edit: n.id });
  if (a === 'moment') {
    let root = n;
    while (root?.parent) root = m.items.get(root.parent);
    startNode(path, null, root ? { after: root.id } : {});
  }
  return true;
}
