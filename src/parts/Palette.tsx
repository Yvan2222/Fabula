import { useEffect, useMemo, useRef, useState, type ButtonHTMLAttributes } from 'react';
import { api } from '../core/api';
import { useT, type Key } from '../core/i18n';
import { isService, openFile, titleOf, useApp } from '../core/store';
import { search, useEverything, type Found, type Group } from '../core/find';
import { openScript, placeOf, useSchemes } from '../core/schemes';
import { cardOf, openCard } from '../core/world';
import { dirOf, match } from '../core/tree';
import type { Hit } from '../core/types';
import { Icon, type IconName } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';
import { Frame } from '../ui/kit';
import { focusView } from './Tree';

const TITLE: Record<Group, Key> = { nodes: 'insert.nodes', cards: 'insert.cards', sounds: 'insert.sounds', frames: 'insert.frames', pictures: 'insert.pictures' };
const ICON: Record<Group, IconName> = { nodes: 'graph', cards: 'card', sounds: 'wave', frames: 'film', pictures: 'img' };
const TINT: Record<Group, string> = { nodes: 'var(--acc)', cards: 'var(--world)', sounds: 'var(--aud)', frames: 'var(--brd)', pictures: 'var(--ref)' };
function FoundRow({ f, ...rest }: { f: Found } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest}><Icon name={ICON[f.group]} color={TINT[f.group]} /><span className="name">{f.name}</span><small>{f.detail}</small></button>;
}

/** Общий поиск: ноды и карточки, файлы по именам и текст внутри них. «@» и «/» сужают поиск, как в тексте. */
export function Palette() {
  const t = useT();
  const everything = useApp((s) => s.entries);
  const places = useSchemes((s) => s.places);
  const entries = useMemo(() => everything.filter((e) => !isService(e.path)), [everything]);
  const tabs = useApp((s) => s.tabs);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const close = () => useApp.setState({ palette: false });

  const linkable = useEverything();
  // «@» в начале ищет только ноды и карточки, «/» — звуки, кадры и картинки, как в тексте.
  const mode = query.startsWith('@') ? '@' : query.startsWith('/') ? '/' : '';
  const words = mode ? query.slice(1) : query;
  const groups = useMemo(() => {
    if (!mode && !words.trim()) return [];
    const kinds: Group[] = mode === '/' ? ['sounds', 'frames', 'pictures'] : ['nodes', 'cards'];
    return search(linkable, words, kinds, mode ? 30 : 5);
  }, [linkable, mode, words]);
  const found = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  const files = useMemo(() => {
    if (mode) return [];
    // Ноды и карточки уже есть выше своими строками, их тексты в файлах не повторяем.
    if (query.trim()) return match(entries.filter((e) => !placeOf(e.path) && !cardOf(e.path)), query, 12);
    const open = tabs.map((x) => x.path);
    return entries.filter((e) => open.includes(e.path)).concat([...entries].filter((e) => !e.dir && !open.includes(e.path)).sort((a, b) => b.time - a.time).slice(0, 10));
  }, [entries, query, tabs, places, mode]);

  useEffect(() => {
    setAt(0);
    if (mode || query.trim().length < 2) return setHits([]);
    let here = true;
    const wait = setTimeout(() => api.search(query).then((h) => here && setHits(h), () => here && setHits([])), 140);
    return () => { here = false; clearTimeout(wait); };
  }, [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const all = [...found.map((f) => ({ path: f.path, line: undefined as number | undefined, f })), ...files.map((f) => ({ path: f.path, line: undefined as number | undefined, f: null })), ...hits.map((h) => ({ ...h, f: null }))];
  const go = (i: number) => {
    const it = all[i];
    if (!it) return;
    close();
    if (it.f?.kind === 'node') openScript(it.path);
    else if (it.f?.kind === 'card') openCard(it.path);
    else openFile(it.path, { pin: true, line: it.line });
    focusView();
  };
  const row = (i: number) => ({ type: 'button' as const, role: 'option', 'aria-selected': i === at, tabIndex: -1, onPointerMove: () => setAt(i), onClick: () => go(i) });

  return (
    <div className="veil top" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="modal find op" role="dialog" aria-modal="true" aria-label={t('find.title')}
        onKeyDown={(e) => {
          const n = all.length || 1;
          if (e.key === 'Escape') close();
          else if (e.key === 'ArrowDown') setAt((at + 1) % n);
          else if (e.key === 'ArrowUp') setAt((at - 1 + n) % n);
          else if (e.key === 'Enter') go(at);
          else if (e.key !== 'Tab') return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <Frame className="pad">
          <div className="findbox"><Icon name="search" size={18} color="var(--mu)" /><input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('find.hint')} aria-label={t('find.title')} spellCheck={false} /></div>
          <div className="results" role="listbox" ref={list}>
            {groups.map((g) => (
              <div key={g.group} role="group" aria-label={t(TITLE[g.group])}>
                <h3>{t(TITLE[g.group])}</h3>
                {g.items.map((f) => <FoundRow key={f.path} f={f} {...row(found.indexOf(f))} />)}
              </div>
            ))}
            {groups.length > 0 && files.length > 0 && <h3>{t('find.files')}</h3>}
            {files.map((f, i) => (
              <button key={f.path} {...row(found.length + i)}><Icon name={iconOf(f.path)} color={tintOf(f.path)} /><span className="name">{titleOf(f.path)}</span><small>{placeOf(f.path)?.scheme ?? dirOf(f.path)}</small></button>
            ))}
            {hits.length > 0 && <h3>{t('find.inside')}</h3>}
            {hits.map((h, k) => (
              <button key={`${h.path}:${h.line}`} className="hit" {...row(found.length + files.length + k)}><span className="quote">{h.before}<mark>{h.hit}</mark>{h.after.replace(/\s\^[A-Za-z0-9-]+$/, '')}</span><small>{titleOf(h.path)}, {t('find.lineN', { n: h.line })}</small></button>
            ))}
            {query.trim() && !all.length && <p className="none">{t('find.nothing')}</p>}
          </div>
        </Frame>
      </div>
    </div>
  );
}
