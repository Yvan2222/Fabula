import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { create } from 'zustand';
import { fileUrl } from '../core/api';
import { useT } from '../core/i18n';
import { FPS, framesIn, indexOf, USUAL_FPS } from '../core/pins';
import { clock, stopSound } from '../core/player';
import { setting, useSetting } from '../core/settings';
import { openFile, useApp } from '../core/store';
import { kindOf, nameOf } from '../core/tree';
import { Icon } from '../ui/Icon';
import { ModelView } from './Model';
import { iconOf } from '../ui/fileLook';

/** Адрес файла проекта для показа. Меняется вместе с файлом, поэтому старая картинка не застревает. */
export function useUrl(path: string): string {
  const project = useApp((s) => s.project);
  const time = useApp((s) => indexOf(s.entries).at.get(path)?.time);
  return project && path ? fileUrl(project.path, path, time) : '';
}
export const isDir = (path: string) => !!indexOf(useApp.getState().entries).at.get(path)?.dir;

/** Адреса кадров папки по порядку. */
function useFrames(path: string): string[] {
  const { project, tree, entries } = useApp();
  return useMemo(() => { const { at } = indexOf(entries); return framesIn(path, tree).map((p) => fileUrl(project!.path, p, at.get(p)?.time)); }, [project, tree, entries, path]);
}

/** Мелкие рисунки увеличиваем без размытия: иначе пиксель-арт превращается в кашу. */
const crisp = (img: HTMLImageElement) => { if (img.naturalWidth && Math.max(img.naturalWidth, img.naturalHeight) <= 256) img.dataset.px = ''; };

/** Уменьшенная картинка, первый кадр видео или папки. */
export function Thumb({ path, alt = nameOf(path) }: { path: string; alt?: string }) {
  const tree = useApp((s) => s.tree);
  const shown = isDir(path) ? (framesIn(path, tree)[0] ?? '') : path;
  const url = useUrl(shown);
  const [bad, setBad] = useState('');
  if (!url || bad === url) return <span className="nothumb"><Icon name={isDir(path) ? 'folder' : iconOf(path)} size={26} width={1.4} color="var(--mu)" /></span>;
  if (kindOf(shown) === 'video') return <video src={`${url}#t=0.1`} preload="metadata" muted playsInline aria-label={alt} onError={() => setBad(url)} />;
  return <img src={url} alt={alt} loading="lazy" decoding="async" draggable={false} onLoad={(e) => crisp(e.currentTarget)} onError={() => setBad(url)} />;
}

/** Листает кадры с нужной скоростью. Если следующий ещё не прочитан с диска, ждёт его, а не перескакивает. */
function useRoll(urls: string[], fps: number, playing: boolean): [number, (i: number) => void] {
  const [i, setI] = useState(0);
  const now = useRef(0);
  const cache = useRef(new Map<string, HTMLImageElement>());
  const n = urls.length;
  const ahead = (from: number) => {
    const map = cache.current;
    for (let k = 0; k < Math.min(n, 10); k++) {
      const url = urls[(from + k) % n]!;
      const have = map.get(url);
      if (have) { map.delete(url); map.set(url, have); continue; }
      const img = new Image();
      img.src = url;
      map.set(url, img);
    }
    while (map.size > 150) map.delete(map.keys().next().value!);
  };
  const go = (to: number) => { now.current = n ? ((to % n) + n) % n : 0; if (n) ahead(now.current); setI(now.current); };
  useEffect(() => { if (now.current >= n) go(0); else if (n) ahead(now.current); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [urls]);
  useEffect(() => {
    if (!playing || n < 2) return;
    let id = 0;
    let last = performance.now();
    const tick = (t: number) => {
      const step = 1000 / fps;
      if (t - last >= step) {
        const next = (now.current + 1) % n;
        if (cache.current.get(urls[next]!)?.complete) { last = t - last > step * 4 ? t : last + step; go(next); } else ahead(next);
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, fps, urls]);
  return [Math.min(i, Math.max(0, n - 1)), go];
}

/** Кнопки под раскадровкой: играть, шаг по кадрам, полоса. */
function Deck({ playing, toggle, step, value, max, unit, seek, label, children }: {
  playing: boolean; toggle: () => void; step: (by: number) => void; value: number; max: number; unit: number; seek: (v: number) => void; label: string; children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="deck">
      <button type="button" className="play" aria-label={t(playing ? 'node.pause' : 'node.play')} title={t(playing ? 'node.pause' : 'node.play')} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} size={18} width={playing ? 3 : 2} /></button>
      <button type="button" className="ib" aria-label={t('node.prevFrame')} title={t('node.prevFrame')} onClick={() => step(-1)}><Icon name="prev" size={16} /></button>
      <button type="button" className="ib" aria-label={t('node.nextFrame')} title={t('node.nextFrame')} onClick={() => step(1)}><Icon name="next" size={16} /></button>
      <input type="range" min={0} max={max} step={unit} value={value} aria-label={t('node.seek')} aria-valuetext={label} onChange={(e) => seek(Number(e.target.value))} />
      <span className="num">{label}</span>
      {children}
    </div>
  );
}

const keysFor = (toggle: () => void, step: (by: number) => void) => (e: KeyboardEvent) => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  if (e.key === ' ') toggle(); else if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); else return;
  e.preventDefault();
  e.stopPropagation();
};

function FramesPlayer({ path, fps, setFps, strip }: { path: string; fps: number; setFps?: (v: number) => void; strip?: boolean }) {
  const t = useT();
  const urls = useFrames(path);
  const [playing, setPlaying] = useState(false);
  const [i, go] = useRoll(urls, fps, playing);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current, now = el?.children[i] as HTMLElement | undefined;
    if (el && now && (now.offsetLeft < el.scrollLeft || now.offsetLeft + now.offsetWidth > el.scrollLeft + el.clientWidth)) el.scrollLeft = now.offsetLeft - 8;
  }, [i]);
  const toggle = () => setPlaying(!playing);
  const step = (by: number) => { setPlaying(false); go(i + by); };
  const speed = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    useApp.setState({ menu: { x: r.left, y: r.bottom + 4, items: FPS.map((v) => ({ name: t.n('node.fps', v), keys: v === fps ? '✓' : undefined, run: () => setFps?.(v) })) } });
  };
  return (
    <div className="player" onKeyDown={keysFor(toggle, step)}>
      <button type="button" className="screen" onClick={toggle} aria-label={t(playing ? 'node.pause' : 'node.play')}>{urls[i] && <img src={urls[i]} alt={t('node.frame', { n: i + 1, all: urls.length })} draggable={false} onLoad={(e) => crisp(e.currentTarget)} />}</button>
      {urls.length > 1 && (
        <Deck playing={playing} toggle={toggle} step={step} value={i} max={urls.length - 1} unit={1} seek={(v) => { setPlaying(false); go(v); }} label={`${i + 1} / ${urls.length}`}>
          {setFps && <button type="button" className="btn small" title={t('node.speed')} onClick={(e) => speed(e.currentTarget)}>{t('node.perSec', { n: fps })}</button>}
        </Deck>
      )}
      {strip && urls.length > 1 && urls.length <= 240 && (
        <div className="strip" ref={row}>
          {urls.map((u, k) => <button key={u} type="button" aria-label={t('node.frame', { n: k + 1, all: urls.length })} aria-current={k === i} onClick={() => { setPlaying(false); go(k); }}><img src={u} alt="" loading="lazy" decoding="async" draggable={false} onLoad={(e) => crisp(e.currentTarget)} /></button>)}
        </div>
      )}
    </div>
  );
}

function VideoPlayer({ path }: { path: string }) {
  const t = useT();
  const url = useUrl(path);
  const el = useRef<HTMLVideoElement>(null);
  const [s, set] = useState({ playing: false, at: 0, len: 0, bad: false });
  const toggle = () => { const v = el.current; if (!v) return; if (v.paused) { stopSound(); v.volume = setting().volume / 100; v.play().catch(() => {}); } else v.pause(); };
  // Точную частоту кадров браузер не говорит, 1/24 секунды подходит почти любому видео.
  const step = (by: number) => { const v = el.current; if (v) { v.pause(); v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + by / 24)); } };
  const sync = () => { const v = el.current; if (v) set((x) => ({ ...x, at: v.currentTime, len: Number.isFinite(v.duration) ? v.duration : 0 })); };
  if (s.bad) return <p className="partnote">{t('view.badMedia')} <button type="button" className="btn small" onClick={() => openFile(path, { pin: true })}>{t('node.tab')}</button></p>;
  return (
    <div className="player" onKeyDown={keysFor(toggle, step)}>
      <button type="button" className="screen" onClick={toggle} aria-label={t(s.playing ? 'node.pause' : 'node.play')}>
        <video
          ref={el} src={url} preload="metadata" loop playsInline onLoadedMetadata={sync} onTimeUpdate={sync} onSeeked={sync}
          onPlay={() => set((x) => ({ ...x, playing: true }))} onPause={() => set((x) => ({ ...x, playing: false }))} onError={() => set((x) => ({ ...x, bad: true }))}
        />
      </button>
      <Deck playing={s.playing} toggle={toggle} step={step} value={s.at} max={s.len || 1} unit={0.01} seek={(v) => { if (el.current) el.current.currentTime = v; }} label={`${clock(s.at)} / ${clock(s.len)}`} />
    </div>
  );
}

/** Раскадровка целиком: видео, папка с кадрами, GIF или один рисунок. */
export function BoardPlayer({ path, fps, setFps, strip }: { path: string; fps?: number | null; setFps?: (v: number) => void; strip?: boolean }) {
  if (isDir(path)) return <FramesPlayer path={path} fps={fps ?? USUAL_FPS} setFps={setFps} strip={strip} />;
  if (kindOf(path) === 'video') return <VideoPlayer path={path} />;
  return <div className="player"><button type="button" className="screen" onClick={() => openLight([{ path }], 0)}><Thumb path={path} /></button></div>;
}

function FramesLoop({ path, fps, playing }: { path: string; fps: number; playing: boolean }) {
  const urls = useFrames(path);
  const [i] = useRoll(urls, fps, playing);
  return urls[i] ? <img src={urls[i]} alt={nameOf(path)} draggable={false} onLoad={(e) => crisp(e.currentTarget)} /> : null;
}
/** Раскадровка в мини-обзоре: играет сама и по кругу. */
export function BoardLoop({ path, fps }: { path: string; fps?: number | null }) {
  const play = useSetting('peekPlay');
  const sound = useSetting('peekSound');
  const url = useUrl(path);
  const el = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = el.current;
    if (!v || !play) return;
    v.volume = setting().volume / 100;
    v.muted = !sound;
    v.play().catch(() => { v.muted = true; v.play().catch(() => {}); });
  }, [play, sound, url]);
  if (isDir(path)) return <FramesLoop path={path} fps={fps ?? USUAL_FPS} playing={play} />;
  if (kindOf(path) === 'video') return <video ref={el} src={play ? url : `${url}#t=0.1`} preload={play ? 'auto' : 'metadata'} muted={!sound} loop playsInline aria-label={nameOf(path)} />;
  return <Thumb path={path} />;
}

/* Крупный показ поверх программы */

interface Shot { path: string; fps?: number | null }
const useLight = create<{ list: Shot[]; i: number; back: HTMLElement | null }>(() => ({ list: [], i: 0, back: null }));
export const openLight = (list: Shot[], i: number) => useLight.setState({ list, i, back: document.activeElement as HTMLElement | null });
const closeLight = () => { const { back } = useLight.getState(); useLight.setState({ list: [], i: 0, back: null }); if (back?.isConnected) back.focus({ preventScroll: true }); };

export function LightLayer() {
  const { list, i } = useLight();
  return list[i] ? <Light list={list} i={i} /> : null;
}
function Light({ list, i }: { list: Shot[]; i: number }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const shot = list[i]!;
  const step = (by: number) => useLight.setState({ i: (i + by + list.length) % list.length });
  // У раскадровки клавиатура сразу у проигрывателя: пробел играет, стрелки листают кадры.
  useEffect(() => { (box.current!.querySelector<HTMLElement>('.mv, .player .play') ?? box.current!).focus(); }, [shot.path]);
  return (
    <div
      ref={box} className="light" role="dialog" aria-modal="true" aria-label={nameOf(shot.path)} tabIndex={-1}
      onClick={(e) => { if (!(e.target as HTMLElement).closest('button, img, video, input, .mv')) closeLight(); }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') closeLight();
        else if (e.key === 'ArrowRight') step(1);
        else if (e.key === 'ArrowLeft') step(-1);
        else if (e.key === 'Tab') trap(e, box);
        else return;
        if (e.key !== 'Tab') e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className="lightbox">{kindOf(shot.path) === 'model' ? <ModelView key={shot.path} path={shot.path} big /> : kindOf(shot.path) === 'image' ? <Thumb key={shot.path} path={shot.path} /> : <BoardPlayer key={shot.path} path={shot.path} fps={shot.fps} />}</div>
      <footer>
        {list.length > 1 && <button type="button" className="ib" aria-label={t('node.prev')} title={t('node.prev')} onClick={() => step(-1)}><Icon name="back" size={18} /></button>}
        <span>{nameOf(shot.path)}{list.length > 1 && <small> {i + 1} / {list.length}</small>}</span>
        {list.length > 1 && <button type="button" className="ib" aria-label={t('node.nextOne')} title={t('node.nextOne')} onClick={() => step(1)}><Icon name="back" size={18} turn={180} /></button>}
        {!isDir(shot.path) && <button type="button" className="btn small" onClick={() => { closeLight(); openFile(shot.path, { pin: true }); }}>{t('node.tab')}</button>}
        <button type="button" className="btn small" onClick={closeLight}>{t('common.close')}</button>
      </footer>
    </div>
  );
}
function trap(e: KeyboardEvent, box: RefObject<HTMLDivElement | null>) {
  const all = [...box.current!.querySelectorAll<HTMLElement>('button,input,select,.mv')];
  const edge = e.shiftKey ? all[0] : all.at(-1);
  if (document.activeElement === edge || document.activeElement === box.current) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
}
