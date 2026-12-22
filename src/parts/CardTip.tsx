import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { create } from 'zustand';
import { useT } from '../core/i18n';
import { setting, useSettings } from '../core/settings';
import { useApp } from '../core/store';
import { cardAt, colourOf, formsOf, openCard, useWorld, viewOf, type Card } from '../core/world';
import { kindOf } from '../core/tree';
import { indexOf, locate } from '../core/pins';
import { Icon, type IconName } from '../ui/Icon';
import { Frame } from '../ui/kit';
import { Thumb } from './Media';
import { ModelThumb } from './Model';

export const SIGN: Record<string, IconName> = { portrait: 'person', tooltip: 'gem', circle: 'rune', panorama: 'land' };
export const fx = (colour: string) => ({ '--fx': colour }) as CSSProperties;
export const useColour = (card: Card) => colourOf(card, useSettings((z) => z.s.aspects));

/** Первая картинка карточки: из референсов или прямо из её папки. */
export function pictureOf(card: Card, entries = useApp.getState().entries): string | null {
  const index = indexOf(entries);
  for (const pin of card.data.pins.refs) { const p = locate(pin, index); if (p) return p; }
  const skins = new Set(card.skins);
  return (useApp.getState().tree.get(card.path) ?? []).find((e) => !e.dir && kindOf(e.path) === 'image' && !skins.has(e.path.slice(card.path.length + 1)))?.path ?? null;
}
/** Лицо карточки: модель, если она есть, иначе картинка. `scene` наоборот сначала ищет картинку: локацию лучше видно на широком кадре. */
export function Face({ card, scene, tall }: { card: Card; scene?: boolean; tall?: boolean }) {
  const entries = useApp((s) => s.entries);
  const format = useSettings((z) => z.s.modelFormat);
  const form = formsOf(card, entries, format).find((f) => !f.missing);
  const picture = pictureOf(card, entries);
  if (form && !(scene && picture)) return <ModelThumb path={form.path} alt={card.name} tall={tall} />;
  if (picture) return <Thumb path={picture} alt={card.name} />;
  return <span className="nothumb noface"><Icon name={SIGN[viewOf(card)]!} size={40} width={1.2} color="var(--fx)" /></span>;
}
export const Diamond = ({ children, size }: { children: ReactNode; size: number }) => <div className="diamond" style={{ width: size, height: size }}><div>{children}</div></div>;

/* Подсказка */

interface Tip { path: string; box: DOMRect }
export const useTip = create<{ now: Tip | null; full: string | null }>(() => ({ now: null, full: null }));
let timer: ReturnType<typeof setTimeout> | undefined;
const soon = (wait: number, now: Tip | null) => { clearTimeout(timer); timer = setTimeout(() => useTip.setState({ now }), wait); };
const hold = () => clearTimeout(timer);
export const closeTip = () => { clearTimeout(timer); useTip.setState({ now: null }); };
/** Подсказка карточки для ссылки в тексте: та же, что у кнопок-ссылок. */
export const tipCard = (path: string, el: HTMLElement, wait = useTip.getState().now ? 90 : setting().peekDelay) => { if (setting().cardTip) soon(wait, { path, box: el.getBoundingClientRect() }); };
export const untipCard = () => soon(200, null);

/** Ссылка на карточку. Наведение показывает её лицо и свойства, щелчок открывает. */
export function CardLink({ card, children, className = 'cardlink' }: { card: Card; children?: ReactNode; className?: string }) {
  const colour = useColour(card);
  const show = (el: HTMLElement, wait: number) => { if (setting().cardTip) soon(wait, { path: card.path, box: el.getBoundingClientRect() }); };
  useEffect(() => {
    const { path } = card;
    return () => { if (useTip.getState().now?.path === path) closeTip(); };
  }, [card]);
  return (
    <button
      type="button" className={className} style={fx(colour)} onClick={() => { closeTip(); openCard(card.path); }}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') show(e.currentTarget, useTip.getState().now ? 90 : setting().peekDelay); }} onPointerLeave={() => soon(200, null)} onPointerDown={hold}
      onFocus={(e) => { if (e.currentTarget.matches(':focus-visible')) show(e.currentTarget, 0); }} onBlur={() => soon(200, null)}
    >{children ?? card.name}</button>
  );
}

export function CardTipLayer() {
  const now = useTip((s) => s.now);
  const card = useWorld((s) => s.all.find((c) => c.path === now?.path));
  useEffect(() => {
    if (!now) return;
    const away = (e: Event) => { if (!(e.target as HTMLElement | null)?.closest?.('.cardtip')) closeTip(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); closeTip(); } };
    addEventListener('wheel', away, { passive: true });
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    return () => { removeEventListener('wheel', away); removeEventListener('pointerdown', away, true); removeEventListener('keydown', key, true); };
  }, [now]);
  return now && card ? <TipBox key={now.path} card={card} box={now.box} /> : null;
}
function TipBox({ card, box }: { card: Card; box: DOMRect }) {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const colour = useColour(card);
  useLayoutEffect(() => {
    const { offsetWidth: w, offsetHeight: h } = el.current!;
    const x = Math.max(8, Math.min(innerWidth - w - 8, box.left));
    // Под ссылкой, а если там не помещается — над ней.
    const y = box.bottom + 8 + h < innerHeight - 8 ? box.bottom + 8 : Math.max(8, box.top - h - 8);
    setAt({ x, y });
  }, [box, card]);
  return (
    <div ref={el} className="cardtip" style={{ ...fx(colour), left: at?.x ?? 0, top: at?.y ?? 0, visibility: at ? 'visible' : 'hidden' }} role="group" aria-label={card.name} onPointerEnter={hold} onPointerLeave={() => soon(200, null)} onFocus={hold} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) soon(200, null); }}>
      <div className="op"><Frame className="tipbox">
        <div className="tiphead"><Diamond size={72}><Face card={card} /></Diamond><div><h3 className="hd">{card.name}</h3><TagList tags={card.data.tags} /></div></div>
        <div className="dv" />
        {card.brief && <p>{card.brief}</p>}
        {card.data.facts.length > 0 && <dl>{card.data.facts.slice(0, 4).map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {!card.brief && !card.data.facts.length && <p className="mu">{t('card.blank')}</p>}
        <div className="dv" />
        <div className="tipbar"><button type="button" className="btn small" onClick={() => { closeTip(); openFull(card.path); }}>{t('card.expand')}</button><button type="button" className="btn small go" onClick={() => { closeTip(); openCard(card.path); }}>{t('card.open')}</button></div>
      </Frame></div>
    </div>
  );
}
export const TagList = ({ tags }: { tags: string[] }) => (tags.length ? <div className="tags">{tags.map((x) => <span key={x} className="hd">{x}</span>)}</div> : null);
export const openFull = (path: string) => { if (cardAt(path)) useTip.setState({ now: null, full: path }); };
export const closeFull = () => useTip.setState({ full: null });
