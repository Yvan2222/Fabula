import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fileUrl } from '../core/api';
import { useT, type Key } from '../core/i18n';
import { indexOf } from '../core/pins';
import { setting, useSettings } from '../core/settings';
import { useApp } from '../core/store';
import { dirOf, extOf, isInside, nameOf, size, stemOf } from '../core/tree';
import { canShow, openCard, useWorld } from '../core/world';
import type { Stage } from '../model';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/kit';
import { newCard } from './NewCard';
import { openLight } from './Media';

/** Трёхмерная часть большая, поэтому читается при первой модели, а не при запуске программы. */
let lib: Promise<typeof import('../model')> | null = null;
const load = () => (lib ??= import('../model').catch((e) => { lib = null; throw e; }));

const MATES = new Set(['mtl', 'bin', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'tga']);

/** Всё для загрузки модели. Отметка времени общая с текстурами: перекрашенная текстура обновляет и модель. */
function useModel(path: string) {
  const project = useApp((s) => s.project), entries = useApp((s) => s.entries), cards = useWorld((s) => s.all);
  const s = useSettings((z) => z.s);
  const zUp = s.modelUp === 'z', light = s.modelLight, pixels = s.modelPixels, clay = !s.modelMats;
  const found = useMemo(() => {
    const { at } = indexOf(entries);
    const own = at.get(path);
    const home = cards.find((c) => isInside(path, c.path))?.path ?? dirOf(path);
    const near = entries.filter((e) => !e.dir && e.path !== path && isInside(e.path, home) && MATES.has(extOf(e.path)));
    // Соседи за пределами папки модели тоже бывают нужны, но их правка модель не меняет.
    const time = Math.max(own?.time ?? 0, ...near.filter((e) => isInside(e.path, dirOf(path))).map((e) => e.time));
    return { near: near.map((e) => e.path), time, there: !!own, names: near.map((e) => e.path).join('\n') };
  }, [entries, cards, path]);
  const { time, there, names } = found;
  return useMemo(() => {
    const url = (p: string) => fileUrl(project!.path, p, indexOf(useApp.getState().entries).at.get(p)?.time);
    return { src: { path, near: names ? names.split('\n') : [], url, zUp }, time, there, look: { light, pixels, clay }, project: project?.path ?? '' };
  }, [path, names, time, there, zUp, light, pixels, clay, project]);
}

const calm = () => { const s = setting(); return !s.anim || (s.sysMotion && matchMedia('(prefers-reduced-motion: reduce)').matches); };
const clean = (name: string) => name.slice(name.lastIndexOf('|') + 1);

interface Info { clips: string[]; lengths: number[]; missing: string[]; tris: number }
type State = 'load' | 'ok' | 'bad' | 'empty' | 'packed' | 'gone' | 'nogl';

/** Модель, которую можно крутить. `big` — во весь экран или вкладку: там колесо сразу приближает и видна полоса времени. */
export function ModelView({ path, big, onInfo }: { path: string; big?: boolean; onInfo?: (i: Info) => void }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [state, setState] = useState<State>('load');
  const [info, setInfo] = useState<Info>({ clips: [], lengths: [], missing: [], tris: 0 });
  const [clip, setClip] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [spin, setSpin] = useState(() => setting().modelSpin && !calm());
  const [time, setTime] = useState(0);
  const model = useModel(path);
  const shown = useRef('');

  useEffect(() => {
    const el = host.current!;
    let made: Stage | null = null, gone = false;
    const size_ = () => made?.resize(el.clientWidth, el.clientHeight);
    const watch = new ResizeObserver(size_);
    const eye = new IntersectionObserver(([e]) => made?.show(e!.isIntersecting));
    load().then((m) => {
      if (gone) return;
      try { made = new m.Stage(); } catch { setState('nogl'); return; }
      el.prepend(made.canvas);
      size_();
      watch.observe(el);
      eye.observe(el);
      made.onTouch = () => setSpin(false);
      let last = 0;
      made.onTime = (x) => { if (x < 0) { setPlaying(false); return; } const now = performance.now(); if (now - last > 60) { last = now; setTime(x); } };
      setStage(made);
    }, () => setState('bad'));
    return () => { gone = true; watch.disconnect(); eye.disconnect(); made?.canvas.remove(); made?.dispose(); shown.current = ''; };
  }, []);

  useEffect(() => {
    if (!stage) return;
    if (!model.there) return setState('gone');
    let here = true;
    const same = shown.current === path;
    if (!same) setState('load');
    void load().then((m) => m.getModel(model.src, model.time).then((x) => {
      if (!here) return;
      stage.set(x, model.look, same);
      shown.current = path;
      const next: Info = { clips: x.clips.map((c) => clean(c.name)), lengths: x.clips.map((c) => c.duration), missing: x.missing, tris: Math.round(x.tris) };
      setInfo(next);
      onInfo?.(next);
      setState('ok');
      const run = x.clips.length > 0 && setting().modelPlay && !calm();
      const i = same ? Math.min(clip, Math.max(0, x.clips.length - 1)) : 0;
      setClip(i);
      setPlaying(run);
      stage.play(x.clips.length ? i : null);
      stage.run(run);
    }, (e: unknown) => { if (here) setState(e instanceof m.ModelError ? e.fault : 'bad'); }));
    return () => { here = false; };
    // Выбранная анимация меняется отдельно: перечитывать из-за неё модель не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, model, path]);
  useEffect(() => { stage?.spin(spin && state === 'ok'); }, [stage, spin, state]);
  useEffect(() => { stage?.wheel(!!big); }, [stage, big]);

  const toggle = () => { stage?.run(!playing); setPlaying(!playing); };
  const choose = (i: number) => { setClip(i); setTime(0); stage?.play(i); stage?.run(true); setPlaying(true); };
  const keys = (e: KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('select, input')) return;
    const turn = 0.2;
    if (e.key === 'ArrowLeft') stage?.turn(-turn, 0);
    else if (e.key === 'ArrowRight') stage?.turn(turn, 0);
    else if (e.key === 'ArrowUp') stage?.turn(0, -turn);
    else if (e.key === 'ArrowDown') stage?.turn(0, turn);
    else if (e.key === '+' || e.key === '=') stage?.zoom(0.85);
    else if (e.key === '-') stage?.zoom(1 / 0.85);
    else if (e.key === '0') stage?.home();
    else if (e.key === ' ' && info.clips.length && e.target === e.currentTarget) toggle();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div
      ref={host} className={`mv ${big ? 'big' : ''}`} tabIndex={0} role="group" aria-label={t('model.label', { name: stemOf(path) })} data-state={state} onKeyDown={keys}
      onPointerDown={(e) => { if ((e.target as HTMLElement).tagName === 'CANVAS') e.currentTarget.focus({ preventScroll: true }); }}
      onFocus={() => stage?.wheel(true)} onBlur={(e) => { if (!big && !e.currentTarget.contains(e.relatedTarget)) stage?.wheel(false); }}
      onDoubleClick={(e) => { if ((e.target as HTMLElement).tagName === 'CANVAS') stage?.home(); }}
    >
      {state === 'load' && <p className="mvnote">{t('model.load')}</p>}
      {state !== 'load' && state !== 'ok' && <p className="mvnote"><Icon name="cube" size={34} width={1.3} /><span>{t(`model.${state}` as Key, { name: nameOf(path) })}</span></p>}
      {state === 'ok' && (
        <div className="mvbar">
          {info.clips.length > 0 && <button type="button" className="play" aria-label={t(playing ? 'node.pause' : 'node.play')} title={t(playing ? 'node.pause' : 'node.play')} onClick={toggle}><Icon name={playing ? 'pause' : 'play'} size={14} width={playing ? 3 : 2} /></button>}
          {info.clips.length > 1 ? <select aria-label={t('model.clip')} value={clip} onChange={(e) => choose(Number(e.target.value))}>{info.clips.map((n, i) => <option key={i} value={i}>{n}</option>)}</select> : info.clips[0] && <span>{info.clips[0]}</span>}
          {big && info.clips.length > 0 && <input type="range" min={0} max={info.lengths[clip] ?? 0} step={0.01} value={time} aria-label={t('node.seek')} onChange={(e) => { const v = Number(e.target.value); setTime(v); setPlaying(false); stage?.run(false); stage?.seek(v); }} />}
          {info.missing.length > 0 && <span className="bad" title={info.missing.join('\n')}>{t.n('model.missing', info.missing.length, { names: info.missing.slice(0, 2).join(', ') })}</span>}
          <i />
          <IconButton icon="turn" size={16} on={spin} label={t('model.spin')} onClick={() => setSpin(!spin)} />
          <IconButton icon="home" size={16} label={t('model.home')} onClick={() => stage?.home()} />
          {!big && <IconButton icon="expand" size={16} label={t('node.big')} onClick={() => openLight([{ path }], 0)} />}
        </div>
      )}
    </div>
  );
}

/** Неподвижная картинка модели: для каталога, подсказок и списков. Делается, когда до неё дошла прокрутка. */
export function ModelThumb({ path, alt = '', tall }: { path: string; alt?: string; tall?: boolean }) {
  const model = useModel(path);
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [url, setUrl] = useState('');
  const [bad, setBad] = useState(false);
  useEffect(() => {
    if (near) return;
    const eye = new IntersectionObserver((l) => l.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '200px' });
    eye.observe(box.current!);
    return () => eye.disconnect();
  }, [near]);
  useEffect(() => {
    if (!near || !model.there) return;
    let here = true;
    load().then((m) => m.modelShot(model.project, model.src, model.time, model.look, tall ? 'tall' : 'square')).then((u) => { if (here) { setUrl(u); setBad(false); } }, () => here && setBad(true));
    return () => { here = false; };
  }, [near, model, tall]);
  if (url) return <img className="shot" src={url} alt={alt} draggable={false} />;
  return <span ref={box} className="nothumb">{(bad || !model.there) && <Icon name="cube" size={26} width={1.4} color="var(--mu)" />}</span>;
}

/** Файл модели во вкладке. */
export function ModelPage({ path }: { path: string }) {
  const t = useT();
  const [info, setInfo] = useState<Info | null>(null);
  const bytes = useApp((s) => indexOf(s.entries).at.get(path)?.size ?? 0);
  const inside = useWorld((s) => s.all.find((c) => isInside(path, c.path)));
  return (
    <div className="page">
      <div className="viewer mid" tabIndex={-1}><ModelView key={path} path={path} big onInfo={setInfo} /></div>
      <div className="viewbar">
        <span>{extOf(path).toUpperCase()}</span><span>{size(bytes, t.code)}</span>{info && <span>{t.n('count.tris', info.tris)}</span>}
        <div className="zoom">{inside ? <button type="button" onClick={() => openCard(inside.path)}>{t('model.card', { name: inside.name })}</button> : canShow(path) && <button type="button" onClick={() => newCard({ name: stemOf(path), linked: [path] })}>{t('card.fromModel')}</button>}</div>
      </div>
    </div>
  );
}
