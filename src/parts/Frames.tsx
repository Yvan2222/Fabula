import { useEffect } from 'react';
import { create } from 'zustand';
import { docs } from '../core/docs';
import { useT } from '../core/i18n';
import { useSettings } from '../core/settings';
import { Icon } from '../ui/Icon';
import { BoardPlayer, isDir, openLight, Thumb } from './Media';

/*
 * Плеер кадров: один плеер и под ним лента миниатюр со стрелками, как галерея в Steam.
 * В ленте все кадры и картинки, вставленные в этот текст, по порядку. Сам текст держит их значками.
 * Главное на странице — текст, поэтому плеер по умолчанию невысокий, а на широком окне встаёт справа от текста.
 */

/** Кадр в тексте: файл, подпись, место ссылки в тексте и её строка. */
export interface FrameAt { path: string; label: string; at: number; line: number; video: boolean; picture: boolean }

interface GalleryState {
  lists: Record<string, FrameAt[]>;
  sel: Record<string, number>;
  hidden: Record<string, boolean>;
  /** Тексты, над которыми плеер сейчас на экране. */
  shown: Record<string, number>;
}
export const useGallery = create<GalleryState>(() => ({ lists: {}, sel: {}, hidden: {}, shown: {} }));

/** Показать кадр, вставленный в тексте `doc` на месте `at`. Если плеера нет на экране, вернёт false. */
export function showFrame(doc: string, at: number): boolean {
  const st = useGallery.getState();
  const i = (st.lists[doc] ?? []).findIndex((f) => f.at === at);
  if (!st.shown[doc] || i < 0) return false;
  useGallery.setState((s) => ({ sel: { ...s.sel, [doc]: i }, hidden: { ...s.hidden, [doc]: false } }));
  requestAnimationFrame(() => document.querySelector(`.gallery[data-doc="${CSS.escape(doc)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
  return true;
}

const pick = (doc: string, i: number) => useGallery.setState((s) => ({ sel: { ...s.sel, [doc]: i } }));
const hide = (doc: string, on: boolean) => useGallery.setState((s) => ({ hidden: { ...s.hidden, [doc]: on } }));

/** Ширина плеера, когда он стоит справа от текста. */
export const sideWidth = (big: boolean) => (big ? 560 : 420);

/** Сколько миниатюр видно в ленте: в невысоком плеере над текстом их больше и они мельче. */
const seenOf = (side: boolean, big: boolean) => (side ? (big ? 4 : 3) : big ? 4 : 6);

export function Gallery({ doc, side = false }: { doc: string; side?: boolean }) {
  const t = useT();
  const big = useSettings((z) => z.s.framesBig);
  const SEEN = seenOf(side, big);
  const list = useGallery((s) => s.lists[doc]) ?? [];
  const chosen = useGallery((s) => s.sel[doc] ?? 0);
  const hidden = useGallery((s) => !!s.hidden[doc]);
  useEffect(() => {
    useGallery.setState((s) => ({ shown: { ...s.shown, [doc]: (s.shown[doc] ?? 0) + 1 } }));
    return () => useGallery.setState((s) => ({ shown: { ...s.shown, [doc]: (s.shown[doc] ?? 1) - 1 } }));
  }, [doc]);
  if (!list.length) return null;
  if (hidden) {
    return (
      <button type="button" className="galleryshut" onClick={() => hide(doc, false)}>
        <Icon name="film" size={16} color="var(--brd)" />{t('gallery.shut', { n: list.length })}
      </button>
    );
  }
  const n = list.length;
  const sel = Math.max(0, Math.min(chosen, n - 1));
  const cur = list[sel]!;
  const start = Math.max(0, Math.min(sel - 1, n - SEEN));
  const kind = cur.picture ? t('gallery.picture') : cur.video ? t('gallery.video') : isDir(cur.path) ? t('gallery.frames') : t('gallery.frame');
  const toText = () => {
    const view = docs.view;
    if (!view || docs.current?.path !== doc) return;
    view.dispatch({ selection: { anchor: Math.min(cur.at, view.state.doc.length) }, scrollIntoView: true });
    view.focus();
  };
  return (
    <section className={`gallery ${side ? 'side' : ''} ${big ? 'big' : ''}`} data-doc={doc} aria-label={t('gallery.title')}>
      <div className="gview">
        <BoardPlayer key={cur.path} path={cur.path} />
        <span className={`gkind ${cur.picture ? 'pic' : ''}`}>{kind}</span>
        <button type="button" className="gfull ib" aria-label={t('gallery.full')} onClick={() => openLight(list.map((f) => ({ path: f.path })), sel)}><Icon name="expand" size={20} /></button>
      </div>
      {n > 1 && (
        <>
          <div className="gstrip">
            <button type="button" className="btn gprev" aria-label={t('gallery.prev')} disabled={sel === 0} onClick={() => pick(doc, sel - 1)}><Icon name="prev" /></button>
            <div className="gthumbs" style={{ gridTemplateColumns: `repeat(${SEEN}, minmax(0, 1fr))` }}>
              {list.slice(start, start + SEEN).map((f, k) => (
                <button key={`${f.at}`} type="button" className="gthumb" aria-label={f.label} aria-pressed={start + k === sel} onClick={() => pick(doc, start + k)}>
                  <Thumb path={f.path} alt={f.label} />
                  {f.video && <span className="gplay" aria-hidden="true"><Icon name="play" size={14} /></span>}
                </button>
              ))}
            </div>
            <button type="button" className="btn gnext" aria-label={t('gallery.next')} disabled={sel === n - 1} onClick={() => pick(doc, sel + 1)}><Icon name="next" /></button>
          </div>
          {n > SEEN && <span className="gbar" aria-hidden="true"><i style={{ left: `${(start / n) * 100}%`, width: `${(SEEN / n) * 100}%` }} /></span>}
        </>
      )}
      <div className="gfoot">
        <b>{cur.label}</b>
        <span>{t('gallery.line', { n: cur.line })} · {sel + 1} / {n}</span>
        <button type="button" className="btn small" aria-pressed={big} onClick={() => useSettings.getState().set({ framesBig: !big })}>{t(big ? 'gallery.smaller' : 'gallery.bigger')}</button>
        <button type="button" className="btn small" onClick={toText}>{t('gallery.toText')}</button>
        <button type="button" className="btn small" onClick={() => hide(doc, true)}>{t('gallery.hide')}</button>
      </div>
    </section>
  );
}
