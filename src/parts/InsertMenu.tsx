import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fileUrl } from '../core/api';
import { docs } from '../core/docs';
import { search, useEverything, type Found, type Group } from '../core/find';
import { useT, type Key } from '../core/i18n';
import { indexOf } from '../core/pins';
import { playSound, usePlayer } from '../core/player';
import { useApp } from '../core/store';
import { cardAt, colourOf, viewOf } from '../core/world';
import { Icon, type IconName } from '../ui/Icon';
import { Frame } from '../ui/kit';
import { SIGN } from './CardTip';
import { pick, useInsert } from './insert';
import { Thumb } from './Media';

const GROUPS: Record<'@' | '/', Group[]> = { '@': ['nodes', 'cards'], '/': ['sounds', 'frames', 'pictures'] };
const TITLE: Record<Group, Key> = { nodes: 'insert.nodes', cards: 'insert.cards', sounds: 'insert.sounds', frames: 'insert.frames', pictures: 'insert.pictures' };
const ICON: Record<Group, IconName> = { nodes: 'graph', cards: 'card', sounds: 'wave', frames: 'film', pictures: 'img' };
const TINT: Record<Group, string> = { nodes: 'var(--acc)', cards: 'var(--world)', sounds: 'var(--aud)', frames: 'var(--brd)', pictures: 'var(--ref)' };

/** Кнопка «послушать» у звука в списке: слушаем, не закрывая меню. */
function Listen({ path }: { path: string }) {
  const t = useT();
  const on = usePlayer((s) => s.path === path && s.playing);
  const listen = () => {
    const { project, entries } = useApp.getState();
    if (project) playSound(path, fileUrl(project.path, path, indexOf(entries).at.get(path)?.time));
  };
  return (
    <span role="button" tabIndex={-1} className={`listen ${on ? 'on' : ''}`} aria-label={t(on ? 'node.pause' : 'node.play')} onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); listen(); }}>
      <Icon name={on ? 'pause' : 'play'} size={12} width={on ? 3 : 2.2} />
    </span>
  );
}

function Look({ f }: { f: Found }) {
  if (f.group === 'frames' || f.group === 'pictures') return <span className="menupic"><Thumb path={f.path} /></span>;
  const card = f.group === 'cards' ? cardAt(f.path) : undefined;
  return <Icon name={card ? (SIGN[viewOf(card)] ?? 'card') : ICON[f.group]} size={16} color={card ? colourOf(card) : TINT[f.group]} />;
}

/** Меню вставки в тексте: `@` — ноды и карточки, `/` — звуки, кадры и картинки. */
export function InsertMenu() {
  const t = useT();
  const now = useInsert((s) => s.now);
  const at = useInsert((s) => s.at);
  const all = useEverything();
  const box = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<{ x: number; y: number } | null>(null);
  const groups = useMemo(() => (now ? search(all, now.query, GROUPS[now.kind], now.query.trim() ? 30 : 8, docs.current?.path) : []), [all, now]);
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);

  useLayoutEffect(() => {
    useInsert.setState({ shown: flat.map((f) => ({ path: f.path, embed: now?.kind === '/' })) });
  }, [flat, now?.kind]);
  useLayoutEffect(() => {
    if (!now || !box.current) return setSpot(null);
    const { offsetWidth: w, offsetHeight: h } = box.current;
    const x = Math.max(8, Math.min(innerWidth - w - 8, now.place.left - 10));
    // Под строкой, а если там тесно — над ней.
    const y = now.place.bottom + 6 + h < innerHeight - 8 ? now.place.bottom + 6 : Math.max(8, now.place.top - h - 6);
    setSpot((s) => (s?.x === x && s.y === y ? s : { x, y }));
  }, [now, flat.length]);
  useLayoutEffect(() => {
    box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [at, flat]);

  if (!now) return null;
  let i = -1;
  return (
    <div ref={box} className="insertmenu" style={{ left: spot?.x ?? 0, top: spot?.y ?? 0, visibility: spot ? 'visible' : 'hidden' }} onMouseDown={(e) => e.preventDefault()}>
      <Frame className="pad">
        <div className="menuhead"><b className="hd">{now.kind === '@' ? '@' : '/'}</b>{now.query ? <span>{now.query}</span> : <small>{t(now.kind === '@' ? 'insert.hintAt' : 'insert.hintSlash')}</small>}</div>
        <div className="menulist" role="listbox" aria-label={t(now.kind === '@' ? 'insert.hintAt' : 'insert.hintSlash')}>
          {groups.map((g) => (
            <div key={g.group} role="group" aria-label={t(TITLE[g.group])}>
              <h3>{t(TITLE[g.group])}</h3>
              {g.items.map((f) => {
                const me = ++i;
                return (
                  <div
                    key={f.path} role="option" aria-selected={me === at} className="menurow" data-path={f.path}
                    onPointerMove={() => { if (useInsert.getState().at !== me) useInsert.setState({ at: me }); }} onClick={() => pick({ path: f.path, embed: now.kind === '/' })}
                  >
                    <Look f={f} />
                    <span className="name">{f.name}</span>
                    <small>{f.detail}</small>
                    {f.group === 'sounds' && <Listen path={f.path} />}
                  </div>
                );
              })}
            </div>
          ))}
          {!flat.length && <p className="none">{t('find.nothing')}</p>}
        </div>
        <div className="menufoot">{t('insert.keys')}</div>
      </Frame>
    </div>
  );
}
