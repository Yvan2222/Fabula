import { EditorView } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouse, type RefObject } from 'react';
import { api } from '../core/api';
import { docs, useDocs, type Doc } from '../core/docs';
import { useT } from '../core/i18n';
import { placeOf, useSchemes } from '../core/schemes';
import { useSetting, useSettings } from '../core/settings';
import { closeTab, errorText, pin, useApp } from '../core/store';
import { CARD_TEXT } from '../core/pins';
import { dirOf, nameOf } from '../core/tree';
import { asError } from '../core/types';
import { cardOf, useWorld } from '../core/world';
import { CardPage } from './Card';
import { Title, Trouble } from './DocParts';
import { Gallery, sideWidth, useGallery } from './Frames';
import { relook } from './markdown';
import { NodePage } from './Node';

/** Лист с текстом: редактор, прокрутка, переход к строке. Один и тот же на странице файла, в папке ноды и в карточке. */
export function useSheet(doc: Doc, focus = true) {
  const scroll = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const jump = useApp((s) => s.jump);
  const s = useSettings((z) => z.s);

  useLayoutEffect(() => {
    const view = new EditorView({ state: doc.state, parent: host.current! });
    docs.attach(doc, view);
    const el = scroll.current!;
    el.scrollTop = doc.scroll;
    // Если файл открыли щелчком в дереве, стрелки продолжают ходить по дереву.
    if (focus && !document.activeElement?.closest('.tree, .veil')) view.focus();
    return () => {
      doc.scroll = el.scrollTop;
      docs.detach(doc);
      view.destroy();
    };
  }, [doc, focus]);

  useEffect(() => {
    const view = docs.view;
    if (!view || !jump || jump.path !== doc.path) return;
    const line = view.state.doc.line(Math.min(jump.line, view.state.doc.lines));
    view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) });
    view.focus();
    useApp.setState({ jump: null });
  }, [jump, doc]);

  // Вид текста поменялся в настройках: редактору нужно измерить строки заново.
  useEffect(() => {
    docs.view?.dispatch({ effects: relook.of(null) });
    docs.view?.requestMeasure();
  }, [s.docSize, s.docWidth, s.docFont, s.spell, s.marks, s.frameView, s.aspects, s.lang]);

  // Ссылки в тексте ведут на файлы, ноды и карточки: если что-то из них появилось, пропало или
  // переименовано, вставки нужно найти заново.
  const entries = useApp((z) => z.entries);
  const places = useSchemes((z) => z.places);
  const cards = useWorld((z) => z.all);
  useEffect(() => { docs.view?.dispatch({ effects: relook.of(null) }); }, [entries, places, cards]);

  const changed = useDocs((z) => z.info[doc.path]?.dirty);
  useEffect(() => { if (changed) pin(doc.path); }, [changed, doc]);

  return {
    scroll, host, className: `sheet ${s.docFont === 'mono' ? 'mono' : ''}`, style: { maxWidth: s.docWidth, fontSize: s.docSize },
    /** Щелчок по пустому месту вокруг текста ставит курсор в текст. */
    press: (e: ReactMouse) => {
      const el = e.target as HTMLElement;
      if (e.target === e.currentTarget || el.classList.contains('sheet') || el.classList.contains('script')) { e.preventDefault(); docs.view?.focus(); }
    },
  };
}

/** Ширина места под текстом: от неё зависит, встанет ли плеер кадров справа. */
function useRoom(ref: RefObject<HTMLDivElement | null>) {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setRoom(el.clientWidth);
    const watch = new ResizeObserver(() => setRoom(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return room;
}

const SIDE_GAP = 32;

function Page({ doc }: { doc: Doc }) {
  const sheet = useSheet(doc);
  const room = useRoom(sheet.scroll);
  const s = useSettings((z) => z.s);
  const frames = useGallery((z) => (z.lists[doc.path]?.length ?? 0) > 0 && !z.hidden[doc.path]);
  const sideW = sideWidth(s.framesBig);
  const side = s.framesSide && frames && room >= s.docWidth + SIDE_GAP + sideW;
  const style = side ? { ...sheet.style, maxWidth: s.docWidth + SIDE_GAP + sideW, '--sidew': `${sideW}px` } as CSSProperties : sheet.style;
  return (
    <div className="page">
      <Trouble doc={doc} />
      <div ref={sheet.scroll} className="scroll" onMouseDown={sheet.press}>
        <div className={`${sheet.className} ${side ? 'withside' : ''}`} style={style}>
          <Title key={doc.path} path={doc.path} />
          <Gallery doc={doc.path} side={side} />
          <div ref={sheet.host} className="texthost" />
        </div>
      </div>
    </div>
  );
}

export function Editor({ path }: { path: string }) {
  const t = useT();
  const [doc, setDoc] = useState<Doc | null>(docs.get(path) ?? null);
  const [bad, setBad] = useState('');
  useSetting('lang');
  useSchemes((s) => s.places);
  const place = placeOf(path);
  const node = useSchemes((s) => (place ? s.all.find((x) => x.path === place.scheme)?.nodes.find((n) => n.id === place.id) : undefined));
  const card = useWorld((s) => (nameOf(path) === CARD_TEXT ? s.all.find((c) => c.path === dirOf(path)) : undefined));
  useEffect(() => {
    let here = true;
    // У ноды или карточки, которую сделали папкой в Проводнике, текста может ещё не быть: заводим пустой.
    const open = () => docs.open(path).catch(async (e: unknown) => {
      if (asError(e).code !== 'missing' || !(placeOf(path) || cardOf(path))) throw e;
      await api.write(path, '', null);
      return docs.open(path);
    });
    open().then((d) => here && setDoc(d), (e) => here && setBad(errorText(e)));
    return () => { here = false; };
  }, [path]);
  if (bad) return <div className="empty"><h2 className="hd">{nameOf(path)}</h2><p>{bad}</p><button type="button" className="btn" onClick={() => void closeTab(path)}>{t('tabs.close')}</button></div>;
  if (!doc) return <div className="page" />;
  if (card) return <CardPage doc={doc} card={card} />;
  return place && node ? <NodePage doc={doc} place={place} node={node} /> : <Page doc={doc} />;
}
