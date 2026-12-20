import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointer } from 'react';
import { api } from '../core/api';
import { useDocs } from '../core/docs';
import { tr, useT } from '../core/i18n';
import { SCRIPT, seriesOf } from '../core/graph';
import { pinPaths, spotNow, spotOf } from '../core/node';
import { isScheme, showNode, useSchemes } from '../core/schemes';
import { setting, useSetting, useSettings } from '../core/settings';
import {
  closeProject, collapseAll, createFile, currentDir, duplicate, fail, fillCatalogs, move, needsCatalogs, openFile, openProject, pick, remove, rename, startDraft, toggle, useApp,
  type MenuItem,
} from '../core/store';
import { dirOf, isInside, nameOf, rows, stemOf, topmost, type Row } from '../core/tree';
import { canShow, cardOf, colourOf, makeCard, openCard, sectionOf, textOf, useWorld, WORLD } from '../core/world';
import { Icon } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';
import { hitAt, sameOver } from '../ui/drop';
import { IconButton } from '../ui/kit';
import { newCard } from './NewCard';
import { newScheme } from './NewScheme';
import { askFolder, newProject } from './Start';
import { cardMenu } from './World';

const HEIGHT = { tight: 25, mid: 29, loose: 35 };
type Line = Row | { input: true; depth: number; folder: boolean; dir: string };

/** Строка ввода имени прямо в дереве: для нового файла, папки и переименования. */
function NameInput({ start, stem, folder, done, cancel }: { start: string; stem: number; folder: boolean; done: (v: string) => Promise<boolean>; cancel: () => void }) {
  const t = useT();
  const box = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(start);
  const going = useRef(false);
  useLayoutEffect(() => {
    box.current!.focus();
    box.current!.setSelectionRange(0, stem);
  }, [stem]);
  const finish = async () => {
    if (going.current) return;
    if (!value.trim()) return cancel();
    going.current = true;
    const ok = await done(value);
    going.current = false;
    if (!ok) box.current?.focus();
  };
  return (
    <input
      ref={box} className="rowname" value={value} aria-label={t(folder ? 'tree.folderName' : 'tree.fileName')} placeholder={t(folder ? 'tree.folderName' : 'tree.fileName')} spellCheck={false}
      onChange={(e) => setValue(e.target.value)} onBlur={() => void finish()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') void finish();
        if (e.key === 'Escape') { going.current = true; cancel(); }
      }}
    />
  );
}

function fileMenu(paths: string[], isDir: boolean): MenuItem[] {
  const t = tr();
  const one = paths.length === 1 ? paths[0]! : null;
  const dir = one === null ? '' : isDir ? one : dirOf(one);
  const list: MenuItem[] = [];
  if (one !== null) {
    list.push(
      { name: t('tree.newFile'), keys: setting().keys.newFile, run: () => startDraft({ mode: 'file', dir }) },
      { name: t('tree.newFolder'), keys: setting().keys.newFolder, run: () => startDraft({ mode: 'folder', dir }) },
    );
  }
  if (one) {
    list.push(
      { name: t('tree.rename'), keys: setting().keys.rename, line: true, run: () => startDraft({ mode: 'rename', path: one }) },
      { name: t('tree.duplicate'), run: () => void duplicate(one) },
    );
  }
  if (one !== null) {
    list.push({ name: t('tree.reveal'), line: !one, run: () => void api.reveal(one).catch(fail) });
    if (one && !isDir) list.push({ name: t('tree.launch'), run: () => void api.launch(one).catch(fail) });
  }
  const spot = paths[0] && !paths.some((p) => p.startsWith('Схемы')) ? spotNow() : null;
  // Карточку закрепляют в ноде, а не в ней самой.
  if (spot && !paths.some((p) => isInside(p, spot.path)) && (spot.place || !paths.some((p) => cardOf(p)))) list.push({ name: t('node.pinTo', { name: spot.name }), line: true, run: () => void pinPaths(spot, paths, null) });
  if (one) {
    const deep = one.split('/').length, world = one.startsWith('Мир/') || one === 'Мир';
    const home = useWorld.getState().all.find((c) => isInside(one, c.path));
    if (world && isDir && deep <= 2) list.push({ name: t('card.new'), line: true, run: () => newCard({ section: sectionOf(one) || 'Персонажи' }) });
    else if (world && isDir && !home) list.push({ name: t('card.make'), line: true, run: () => void makeCard(one) });
    else if (!isDir && canShow(one) && !home) list.push({ name: t('card.fromModel'), line: true, run: () => newCard({ name: stemOf(one), linked: [one], ...(world && deep > 2 ? { section: sectionOf(one) } : {}) }) });
  }
  if (one && !isDir && one.startsWith('Сценарий/')) list.push({ name: t('scheme.forScript'), line: true, run: () => newScheme(stemOf(one).split(/[,.]/)[0]!.trim()) });
  if (one && isDir && (one === 'Схемы' || /^Схемы\/[^/]+$/.test(one)) && !isScheme(one)) list.push({ name: t('graph.new'), line: true, run: () => newScheme(one === 'Схемы' ? '' : seriesOf(`${one}/x`)) });
  if (paths[0]) list.push({ name: one ? t('tree.delete') : t.n('tree.deleteMany', paths.length), keys: t('key.Delete'), danger: true, line: one !== null, run: () => void remove(paths) });
  return list;
}

export function Tree() {
  const t = useT();
  const { project, tree, open, picked, active, draft, over, truncated } = useApp();
  const info = useDocs((s) => s.info);
  const places = useSchemes((s) => s.places);
  useSchemes((s) => s.all);
  const cards = useWorld((s) => s.all);
  const cardDirs = useMemo(() => new Map(cards.map((c) => [c.path, c])), [cards]);
  const height = HEIGHT[useSetting('dense')];
  const width = useSetting('treeWidth');
  const recent = useSetting('recent');
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef<string | null>(null);
  const [view, setView] = useState({ top: 0, size: 800 });
  const [drag, setDrag] = useState<{ x: number; y: number; n: number; name: string } | null>(null);

  const list = useMemo<Line[]>(() => {
    const out: Line[] = rows(tree, open);
    if (draft && draft.mode !== 'rename') {
      const at = draft.dir ? out.findIndex((r) => 'entry' in r && r.entry.path === draft.dir) : -1;
      const depth = draft.dir ? (out[at] as Row | undefined)?.depth ?? -1 : -1;
      out.splice(at + 1, 0, { input: true, depth: depth + 1, folder: draft.mode === 'folder', dir: draft.dir });
    }
    return out;
  }, [tree, open, draft]);
  const paths = useMemo(() => list.map((r) => ('entry' in r ? r.entry.path : '')), [list]);

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setView((v) => ({ ...v, size: el.clientHeight })));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  // Выбранная строка всегда видна.
  const last = picked.at(-1);
  useEffect(() => {
    const i = draft && draft.mode !== 'rename' ? list.findIndex((r) => 'input' in r) : last ? paths.indexOf(last) : -1;
    const el = box.current!;
    if (i < 0) return;
    if (i * height < el.scrollTop) el.scrollTop = i * height;
    else if ((i + 1) * height > el.scrollTop + el.clientHeight - 8) el.scrollTop = (i + 1) * height - el.clientHeight + 8;
  }, [last, paths, height, draft, list]);

  const select = (path: string, e: { ctrlKey: boolean; shiftKey: boolean }) => {
    if (e.shiftKey && anchor.current && paths.includes(anchor.current)) {
      const [a, b] = [paths.indexOf(anchor.current), paths.indexOf(path)].sort((x, y) => x - y) as [number, number];
      pick(paths.slice(a, b + 1).filter(Boolean));
      return;
    }
    anchor.current = path;
    pick(e.ctrlKey ? (picked.includes(path) ? picked.filter((p) => p !== path) : [...picked, path]) : [path]);
  };

  const press = (e: ReactPointer, row: Row) => {
    if (e.button !== 0) return;
    const { path } = row.entry;
    const from = { x: e.clientX, y: e.clientY };
    const what = picked.includes(path) ? picked : [path];
    let on = false;
    let wait: ReturnType<typeof setTimeout> | undefined;
    const go = (ev: PointerEvent) => {
      if (!on && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < 6) return;
      on = true;
      setDrag({ x: ev.clientX, y: ev.clientY, n: what.length, name: nameOf(path) });
      const { dir: hit, pin } = hitAt(ev.clientX, ev.clientY);
      if (!sameOver(pin, useApp.getState().pinOver)) useApp.setState({ pinOver: pin });
      const next = hit !== undefined && !what.some((p) => isInside(hit, p)) ? hit : null;
      if (next === useApp.getState().over) return;
      useApp.setState({ over: next });
      clearTimeout(wait);
      if (next) wait = setTimeout(() => toggle(next, true), 650);
    };
    const end = (drop: boolean) => {
      removeEventListener('pointermove', go);
      removeEventListener('pointerup', up);
      removeEventListener('keydown', esc, true);
      clearTimeout(wait);
      const { over: to, pinOver: pin } = useApp.getState();
      useApp.setState({ over: null, pinOver: null });
      setDrag(null);
      if (on) {
        // Отпускание кнопки после переноса не должно открыть файл.
        const eat = (c: MouseEvent) => c.stopPropagation();
        addEventListener('click', eat, true);
        setTimeout(() => removeEventListener('click', eat, true), 0);
      }
      const spot = pin && spotOf(pin.node);
      if (on && drop && spot) {
        // Клавиатура идёт туда, куда бросили: Ctrl+Z сразу после этого должен отменить закрепление.
        const graph = document.querySelector<HTMLElement>('.graph');
        if (graph) graph.focus({ preventScroll: true }); else (document.activeElement as HTMLElement | null)?.blur();
        void pinPaths(spot, topmost(what), pin.slot);
      }
      else if (on && drop && to === WORLD) { const linked = what.filter(canShow); if (linked.length) newCard({ name: stemOf(linked[0]!), linked }); }
      else if (on && drop && to !== null) void move(what, to);
    };
    const up = () => end(true);
    const esc = (k: globalThis.KeyboardEvent) => { if (k.key === 'Escape') { k.stopPropagation(); end(false); } };
    addEventListener('pointermove', go);
    addEventListener('pointerup', up);
    addEventListener('keydown', esc, true);
  };

  const keys = (e: KeyboardEvent) => {
    const i = last ? paths.indexOf(last) : -1;
    const row = list[i];
    const entry = row && 'entry' in row ? row.entry : null;
    const to = (n: number) => { const p = paths[Math.max(0, Math.min(paths.length - 1, n))]; if (p) select(p, { ctrlKey: false, shiftKey: e.shiftKey }); };
    switch (e.key) {
      case 'ArrowDown': to(i + 1); break;
      case 'ArrowUp': to(i < 0 ? 0 : i - 1); break;
      case 'Home': to(0); break;
      case 'End': to(paths.length - 1); break;
      case 'ArrowRight': if (entry?.dir) { if (open.has(entry.path)) to(i + 1); else toggle(entry.path, true); } break;
      case 'ArrowLeft': if (entry?.dir && open.has(entry.path)) toggle(entry.path, false); else if (entry && dirOf(entry.path)) select(dirOf(entry.path), { ctrlKey: false, shiftKey: false }); break;
      case 'Enter': if (entry?.dir) toggle(entry.path); else if (entry) { openFile(entry.path, { pin: true }); focusView(); } break;
      case 'Delete': void remove(picked); break;
      default: return;
    }
    e.preventDefault();
  };

  const showMenu = (x: number, y: number, path: string, dir: boolean) => {
    const what = path && picked.includes(path) ? picked : path ? [path] : [''];
    if (path && !picked.includes(path)) pick([path]);
    const card = what.length === 1 ? cardDirs.get(what[0]!) : undefined;
    useApp.setState({ menu: { x, y, items: card ? cardMenu(card) : fileMenu(what, dir) } });
  };

  const projectMenu = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const others = recent.filter((x) => x.path !== project?.path).slice(0, 5);
    useApp.setState({
      menu: {
        x: r.left, y: r.bottom + 4,
        items: [
          ...others.map((x) => ({ name: x.name, run: () => void openProject(x.path) })),
          { name: t('start.open'), line: others.length > 0, run: () => void askFolder() },
          { name: t('start.new'), run: newProject },
          { name: t('tree.reveal'), line: true, run: () => void api.reveal('').catch(fail) },
          { name: t('tree.closeProject'), run: () => void closeProject() },
        ],
      },
    });
  };

  const first = Math.max(0, Math.floor(view.top / height) - 6);
  const shown = list.slice(first, first + Math.ceil(view.size / height) + 12);

  return (
    <aside className="side" style={{ width }} aria-label={t('tree.label')}>
      <header className="sidehead" data-dir="">
        <button type="button" className="projname" title={project?.path} onClick={(e) => projectMenu(e.currentTarget)}><span>{project?.name}</span><Icon name="down" size={11} width={2.4} /></button>
        <IconButton icon="newFile" size={17} label={t('tree.newFile')} onClick={() => startDraft({ mode: 'file', dir: currentDir() })} />
        <IconButton icon="newFolder" size={17} label={t('tree.newFolder')} onClick={() => startDraft({ mode: 'folder', dir: currentDir() })} />
        <IconButton icon="collapse" size={17} label={t('tree.collapse')} onClick={collapseAll} />
      </header>
      <div
        ref={box} className={`tree ${over === '' ? 'over' : ''}`} data-dir="" role="tree" aria-multiselectable="true" aria-label={t('tree.label')} tabIndex={0}
        aria-activedescendant={last && paths.includes(last) ? `row-${paths.indexOf(last)}` : undefined}
        onScroll={(e) => setView((v) => ({ ...v, top: (e.target as HTMLElement).scrollTop }))} onKeyDown={keys}
        onClick={(e) => e.target === e.currentTarget && pick([])}
        onContextMenu={(e) => { e.preventDefault(); if (!(e.target as HTMLElement).closest('.row')) showMenu(e.clientX, e.clientY, '', true); }}
      >
        <div style={{ height: list.length * height + 40, position: 'relative', pointerEvents: 'none' }}>
          {shown.map((r, k) => {
            const i = first + k;
            const style = { top: i * height, height, paddingLeft: 8 + r.depth * 16 };
            if ('input' in r) {
              return (
                <div key="new" className="row" style={style}>
                  <span className="caret" /><Icon name={r.folder ? 'folder' : 'doc'} color="var(--mu)" />
                  <NameInput start="" stem={0} folder={r.folder} done={(v) => createFile(r.dir, v, r.folder)} cancel={() => useApp.setState({ draft: null })} />
                </div>
              );
            }
            const { path, dir } = r.entry;
            const editing = draft?.mode === 'rename' && draft.path === path;
            const dirty = info[path]?.dirty;
            const place = dir ? places.get(path) : undefined;
            const card = dir ? cardDirs.get(path) : undefined;
            const name = place ? `${place.num}. ${place.name}` : card?.name ?? nameOf(path);
            return (
              <div
                key={path} id={`row-${i}`} role="treeitem" aria-level={r.depth + 1} aria-selected={picked.includes(path)} aria-expanded={dir ? open.has(path) : undefined} data-path={path}
                data-dir={dir ? path : dirOf(path)} style={style} title={path}
                className={`row ${picked.includes(path) ? 'picked' : ''} ${active === path || (card && active === textOf(card)) ? 'now' : ''} ${over && isInside(path, over) ? 'over' : ''} ${r.depth ? '' : 'top'}`}
                onPointerDown={(e) => !editing && press(e, r)}
                onClick={(e) => {
                  if (editing) return;
                  select(path, e);
                  if (e.ctrlKey || e.shiftKey) return;
                  if ((e.target as HTMLElement).closest('.caret')) toggle(path);
                  else if (place) { showNode(place); if (r.count && !open.has(path)) toggle(path, true); }
                  else if (isScheme(path)) { openFile(path); toggle(path, true); }
                  else if (card) openCard(path, false);
                  else if (dir) toggle(path);
                  else openFile(path);
                }}
                onDoubleClick={() => { if (card && !editing) openCard(path); else if (place && !editing) { openFile(`${path}/${SCRIPT}`, { pin: true }); focusView(); } else if ((!dir || isScheme(path)) && !editing) { openFile(path, { pin: true }); focusView(); } }}
                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); if (!editing) showMenu(e.clientX, e.clientY, path, dir); }}
              >
                <span className="caret">{dir && r.count > 0 && <Icon name="caret" size={10} width={3} turn={open.has(path) ? 90 : 0} />}</span>
                <Icon name={card ? 'card' : dir && isScheme(path) ? 'graph' : iconOf(path, dir)} color={card ? colourOf(card) : dir && r.depth > 0 && !place?.main && !isScheme(path) ? 'var(--mu)' : tintOf(path)} />
                {editing ? (
                  <NameInput start={place?.name ?? card?.name ?? nameOf(path)} stem={dir ? (place?.name ?? card?.name ?? nameOf(path)).length : stemOf(path).length} folder={dir} done={(v) => rename(path, v)} cancel={() => useApp.setState({ draft: null })} />
                ) : (
                  <span className="rowtext">{name}</span>
                )}
                {dirty && <span className="dirt" title={t('status.dirty')} />}
                {dir && r.count > 0 && <span className="count">{r.count}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {truncated && <p className="sidenote">{t('tree.truncated')}</p>}
      {!truncated && needsCatalogs(tree) && <div className="sidenote">{t('tree.noCatalogs')}<button type="button" className="btn small" onClick={() => void fillCatalogs()}>{t('tree.addCatalogs')}</button></div>}
      <div
        className="grip" role="separator" aria-orientation="vertical" aria-label={t('tree.width')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          const left = e.currentTarget.parentElement!.getBoundingClientRect().left;
          const el = e.currentTarget;
          el.onpointermove = (m) => useSettings.getState().set({ treeWidth: Math.round(Math.min(560, Math.max(180, m.clientX - left))) });
          el.onpointerup = () => { el.onpointermove = null; };
        }}
      />
      {drag && <div className="ghost" style={{ left: drag.x + 12, top: drag.y + 10 }}>{drag.n > 1 ? t.n('count.items', drag.n) : drag.name}</div>}
    </aside>
  );
}

/** Переводит ввод в открытый файл. */
export const focusView = () => setTimeout(() => document.querySelector<HTMLElement>('.cm-content, .viewer')?.focus(), 60);
