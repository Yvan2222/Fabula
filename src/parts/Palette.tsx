import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../core/api';
import { useT } from '../core/i18n';
import { isService, openFile, titleOf, useApp } from '../core/store';
import { placeOf, useSchemes } from '../core/schemes';
import { dirOf, match } from '../core/tree';
import type { Hit } from '../core/types';
import { Icon } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';
import { Frame } from '../ui/kit';
import { focusView } from './Tree';

/** Поиск по именам файлов и по тексту внутри них. */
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

  const files = useMemo(() => {
    // Сценарий ноды ищем по её названию: сами файлы называются одинаково.
    if (query.trim()) return match(entries, query, 12, (p) => (placeOf(p) ? `${dirOf(p)}/${placeOf(p)!.name}` : p));
    const open = tabs.map((x) => x.path);
    return entries.filter((e) => open.includes(e.path)).concat([...entries].filter((e) => !e.dir && !open.includes(e.path)).sort((a, b) => b.time - a.time).slice(0, 10));
  }, [entries, query, tabs, places]);

  useEffect(() => {
    setAt(0);
    if (query.trim().length < 2) return setHits([]);
    let here = true;
    const wait = setTimeout(() => api.search(query).then((h) => here && setHits(h), () => here && setHits([])), 140);
    return () => { here = false; clearTimeout(wait); };
  }, [query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const all = [...files.map((f) => ({ path: f.path, line: undefined as number | undefined })), ...hits];
  const go = (i: number) => {
    const it = all[i];
    if (!it) return;
    close();
    openFile(it.path, { pin: true, line: it.line });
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
            {files.map((f, i) => (
              <button key={f.path} {...row(i)}><Icon name={iconOf(f.path)} color={tintOf(f.path)} /><span className="name">{titleOf(f.path)}</span><small>{placeOf(f.path)?.scheme ?? dirOf(f.path)}</small></button>
            ))}
            {hits.length > 0 && <h3>{t('find.inside')}</h3>}
            {hits.map((h, k) => (
              <button key={`${h.path}:${h.line}`} className="hit" {...row(files.length + k)}><span className="quote">{h.before}<mark>{h.hit}</mark>{h.after.replace(/\s\^[A-Za-z0-9-]+$/, '')}</span><small>{titleOf(h.path)}, {t('find.lineN', { n: h.line })}</small></button>
            ))}
            {query.trim() && !all.length && <p className="none">{t('find.nothing')}</p>}
          </div>
        </Frame>
      </div>
    </div>
  );
}
