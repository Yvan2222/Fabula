import { useCallback, useEffect, useRef, useState } from 'react';
import { api, fileUrl } from '../core/api';
import { useT } from '../core/i18n';
import { setting, useSettings } from '../core/settings';
import { fail, useApp } from '../core/store';
import { kindOf, nameOf, size } from '../core/tree';
import { Icon } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';

const useFile = (path: string) => {
  const project = useApp((s) => s.project);
  const entry = useApp((s) => s.entries.find((e) => e.path === path));
  return { url: project ? fileUrl(project.path, path, entry?.time) : '', bytes: entry?.size ?? 0 };
};

export function ImageView({ path }: { path: string }) {
  const t = useT();
  const { url, bytes } = useFile(path);
  const box = useRef<HTMLDivElement>(null);
  const [pic, setPic] = useState<{ w: number; h: number } | null>(null);
  const [bad, setBad] = useState(false);
  const [room, setRoom] = useState({ w: 1, h: 1 });
  /** `null` — вписать в окно. */
  const [zoom, setZoom] = useState<number | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });

  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setRoom({ w: el.clientWidth, h: el.clientHeight }));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const whole = pic ? Math.min((room.w - 48) / pic.w, (room.h - 48) / pic.h) : 1;
  // Мелкие пиксельные картинки увеличиваем ровно в целое число раз, большие только уменьшаем.
  const fit = !pic ? 1 : Math.max(pic.w, pic.h) <= 256 ? Math.max(1, Math.floor(whole)) : Math.min(1, whole);
  const z = zoom ?? Math.max(0.01, fit);

  const zoomTo = useCallback((next: number | null, px = 0, py = 0) => {
    if (next === null) { setZoom(null); setAt({ x: 0, y: 0 }); return; }
    const to = Math.min(64, Math.max(0.05, next));
    // Точка под курсором остаётся на месте.
    setAt((a) => ({ x: px - ((px - a.x) * to) / z, y: py - ((py - a.y) * to) / z }));
    setZoom(to);
  }, [z]);

  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomTo(z * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [z, zoomTo]);

  const code = t.code;
  return (
    <div className="page">
      <div
        ref={box} className="viewer board" tabIndex={0} role="group" aria-label={nameOf(path)}
        onKeyDown={(e) => { if (e.key === '+' || e.key === '=') zoomTo(z * 1.2); else if (e.key === '-') zoomTo(z / 1.2); else if (e.key === '0') zoomTo(null); }}
        onDoubleClick={() => zoomTo(zoom === null ? 1 : null)}
        onPointerDown={(e) => {
          if (e.button > 1) return;
          const el = e.currentTarget, from = { x: e.clientX - at.x, y: e.clientY - at.y };
          el.setPointerCapture(e.pointerId);
          el.onpointermove = (m) => { if (Math.hypot(m.clientX - from.x - at.x, m.clientY - from.y - at.y) > 3) { if (zoom === null) setZoom(z); setAt({ x: m.clientX - from.x, y: m.clientY - from.y }); } };
          el.onpointerup = () => { el.onpointermove = null; };
        }}
      >
        {bad ? <p className="center">{t('view.badImage')}</p> : (
          <img
            src={url} alt={nameOf(path)} draggable={false} onError={() => setBad(true)}
            onLoad={(e) => { const i = e.currentTarget; setPic({ w: i.naturalWidth || 512, h: i.naturalHeight || 512 }); setBad(false); }}
            style={{ width: pic ? pic.w * z : undefined, height: pic ? pic.h * z : undefined, opacity: pic ? 1 : 0, transform: `translate(-50%,-50%) translate(${at.x}px,${at.y}px)`, imageRendering: z > 1 ? 'pixelated' : 'auto' }}
          />
        )}
      </div>
      <div className="viewbar">
        {pic && <span>{pic.w} × {pic.h}</span>}<span>{size(bytes, code)}</span>
        <div className="zoom">
          <button type="button" aria-label={t('view.smaller')} onClick={() => zoomTo(z / 1.25)}>−</button>
          <button type="button" className="pct" title={t('view.real')} onClick={() => zoomTo(1)}>{Math.round(z * 100)} %</button>
          <button type="button" aria-label={t('view.bigger')} onClick={() => zoomTo(z * 1.25)}>+</button>
          <button type="button" aria-pressed={zoom === null} onClick={() => zoomTo(null)}>{t('view.fit')}</button>
        </div>
      </div>
    </div>
  );
}

export function MediaView({ path }: { path: string }) {
  const t = useT();
  const { url, bytes } = useFile(path);
  const [bad, setBad] = useState(false);
  const video = kindOf(path) === 'video';
  const start = (el: HTMLMediaElement | null) => { if (el) el.volume = setting().volume / 100; };
  const props = {
    src: url, controls: true, ref: start, onError: () => setBad(true),
    onVolumeChange: (e: { currentTarget: HTMLMediaElement }) => useSettings.getState().set({ volume: Math.round(e.currentTarget.volume * 100) }),
  };
  return (
    <div className="page">
      <div className="viewer mid" tabIndex={-1}>
        {bad ? <NoPlayer path={path} text={t('view.badMedia')} /> : video ? <video {...props} /> : (
          <div className="sound"><Icon name="wave" size={64} width={1.4} color="var(--aud)" /><h2 className="hd">{nameOf(path)}</h2><audio {...props} /></div>
        )}
      </div>
      <div className="viewbar"><span>{size(bytes, t.code)}</span></div>
    </div>
  );
}

function NoPlayer({ path, text }: { path: string; text: string }) {
  const t = useT();
  return (
    <div className="empty">
      <Icon name={iconOf(path)} size={52} width={1.3} color={tintOf(path)} />
      <h2 className="hd">{nameOf(path)}</h2>
      <p>{text}</p>
      <div className="acts">
        <button type="button" className="btn" onClick={() => void api.reveal(path).catch(fail)}>{t('tree.reveal')}</button>
        <button type="button" className="btn main" onClick={() => void api.launch(path).catch(fail)}>{t('tree.launch')}</button>
      </div>
    </div>
  );
}

export function OtherView({ path }: { path: string }) {
  const t = useT();
  return <div className="page"><div className="viewer mid" tabIndex={-1}><NoPlayer path={path} text={t(kindOf(path) === 'model' ? 'view.model' : 'view.other')} /></div></div>;
}
