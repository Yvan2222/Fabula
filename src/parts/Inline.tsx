import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useT } from '../core/i18n';
import { useMentions, type FrameView } from '../core/links';
import { clock, lengthOf, playSound, usePlayer } from '../core/player';
import { shelf } from '../core/pins';
import { openScript, showNode, useSchemes } from '../core/schemes';
import { setting } from '../core/settings';
import { openFile, titleOf, useApp } from '../core/store';
import { stemOf } from '../core/tree';
import type { Link } from '../core/types';
import { Icon } from '../ui/Icon';
import { BoardPlayer, openLight, Thumb, useUrl } from './Media';
import { Peek } from './Peek';

/* Вставки в тексте, которые рисует React. Сам текст и места вставок — в `wiki.ts`. */

/** Звук в строке: играет и останавливается, пока играет — показывает время. */
export function InlineSound({ path, label }: { path: string; label: string }) {
  const t = useT();
  const url = useUrl(path);
  const [len, setLen] = useState<number | null>(null);
  const now = usePlayer((s) => (s.path === path ? s : null));
  const bad = usePlayer((s) => s.bad === path);
  useEffect(() => { let here = true; if (url) void lengthOf(url).then((v) => here && setLen(v)); return () => { here = false; }; }, [url]);
  const all = now?.len || len || 0;
  const time = all ? (now && (now.playing || now.at > 0) ? `${clock(now.at)} / ${clock(all)}` : clock(all)) : '';
  return (
    <button
      type="button" className={`soundchip ${now?.playing ? 'on' : ''} ${bad ? 'bad' : ''}`} title={bad ? t('node.badSound') : stemOf(path)}
      aria-label={`${t(now?.playing ? 'node.pause' : 'node.play')}: ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => playSound(path, url)}
    >
      <Icon name={now?.playing ? 'pause' : 'play'} size={12} width={now?.playing ? 3 : 2.2} />
      <span>{label}</span>
      {time && <small>{time}</small>}
      {now && all > 0 && <i style={{ width: `${(now.at / all) * 100}%` }} />}
    </button>
  );
}

const VIEWS: FrameView[] = ['big', 'mini', 'hidden'];
/** Три кнопки вида у кадра. */
function ViewBar({ now, set }: { now: FrameView; set: (v: FrameView) => void }) {
  const t = useT();
  return (
    <span className="fvbar" role="group" aria-label={t('frames.view')}>
      {VIEWS.map((v) => <button key={v} type="button" aria-pressed={v === now} onMouseDown={(e) => e.preventDefault()} onClick={() => set(v)}>{t(`opt.frameView.${v}`)}</button>)}
    </span>
  );
}

/** Кадр мини-картинкой в строке. Щелчок открывает его крупно поверх программы. */
export function InlineMini({ path, label, setView }: { path: string; label: string; setView: (v: FrameView) => void }) {
  const t = useT();
  return (
    <span className="minibox">
      <button type="button" className="minipic" title={label} aria-label={`${t('node.big')}: ${label}`} onMouseDown={(e) => e.preventDefault()} onClick={() => openLight([{ path }], 0)}><Thumb path={path} alt={label} /></button>
      <ViewBar now="mini" set={setView} />
    </span>
  );
}

/** Кадр крупно, под своей строкой: раскадровка играет, картинка открывается по щелчку. */
export function InlineBig({ path, label, setView }: { path: string; label: string; setView: (v: FrameView) => void }) {
  return (
    <div className="bigframe">
      <BoardPlayer path={path} />
      <div className="bigfoot"><Icon name="film" size={14} color="var(--brd)" /><span>{label}</span><ViewBar now="big" set={setView} /></div>
    </div>
  );
}

/* Мини-обзор ноды при наведении на ссылку */

const useNodeTip = create<{ now: { path: string; box: DOMRect } | null }>(() => ({ now: null }));
let timer: ReturnType<typeof setTimeout> | undefined;
const soon = (wait: number, now: { path: string; box: DOMRect } | null) => { clearTimeout(timer); timer = setTimeout(() => useNodeTip.setState({ now }), wait); };
export const nodeTip = (path: string, el: HTMLElement) => soon(useNodeTip.getState().now ? 90 : setting().peekDelay, { path, box: el.getBoundingClientRect() });
export const untipNode = () => soon(200, null);

export function NodeTipLayer() {
  const t = useT();
  const now = useNodeTip((s) => s.now);
  const place = useSchemes((s) => (now ? s.places.get(now.path) : undefined));
  const node = useSchemes((s) => (place ? s.all.find((x) => x.path === place.scheme)?.nodes.find((n) => n.id === place.id) : undefined));
  const { entries, tree } = useApp();
  const places = useSchemes((s) => s.places);
  useEffect(() => {
    if (!now) return;
    const away = (e: Event) => { if (!(e.target as HTMLElement | null)?.closest?.('.glance')) { clearTimeout(timer); useNodeTip.setState({ now: null }); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { clearTimeout(timer); useNodeTip.setState({ now: null }); } };
    addEventListener('wheel', away, { passive: true });
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('wheel', away); removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true); };
  }, [now]);
  if (!now || !node || !place) return null;
  const close = () => { clearTimeout(timer); useNodeTip.setState({ now: null }); };
  const { box } = now;
  return (
    <div className="tiplayer">
      <Peek
        key={node.path} node={node} things={shelf(node, entries, tree, (p) => places.has(p))} pinned={false}
        spot={{ x: box.left, y: box.top, w: box.width, h: box.height }} room={{ w: innerWidth, h: innerHeight }}
        role={{ name: t('link.onScheme'), run: () => { close(); showNode(place); } }} open={() => { close(); openScript(node.path); }}
        enter={() => clearTimeout(timer)} leave={untipNode}
      />
    </div>
  );
}

/* Где упомянуто */

/** Тексты, где есть ссылка на эту ноду или карточку. Щелчок открывает текст на нужной строке. */
export function Mentions({ path, own, label = true }: { path: string; own?: string; label?: boolean }) {
  const t = useT();
  const list = useMentions(path, own);
  if (!list.length) return null;
  const files = new Map<string, Link[]>();
  for (const l of list) files.set(l.file, [...(files.get(l.file) ?? []), l]);
  return (
    <div className="mentions" aria-label={t('link.mentions')}>
      {label && <span className="mu"><Icon name="doc" size={13} />{t('link.mentions')}</span>}
      {[...files].map(([file, at]) => (
        <button key={file} type="button" className="chip" title={`${file}: ${at.map((l) => t('find.lineN', { n: l.line })).join(', ')}`} onClick={() => openFile(file, { pin: true, line: at[0]!.line })}>
          {stemOf(titleOf(file))}{at.length > 1 && <small>×{at.length}</small>}
        </button>
      ))}
    </div>
  );
}
