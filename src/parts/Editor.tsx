import { EditorView } from '@codemirror/view';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { docs, useDocs, type Doc } from '../core/docs';
import { useT, type Key } from '../core/i18n';
import { useSetting, useSettings } from '../core/settings';
import { schemeName, seriesOf } from '../core/graph';
import { openScript, placeOf, showNode, startNode, useSchemes, type Place } from '../core/schemes';
import { closeTab, errorText, fail, pin, rename, useApp } from '../core/store';
import { dirOf, extOf, nameOf, stemOf } from '../core/tree';
import { relook } from './markdown';

/** Имя файла как заголовок. Исправил и нажал Enter — файл переименован. */
function Title({ path, place }: { path: string; place?: Place }) {
  const t = useT();
  const now = place?.name ?? stemOf(path);
  const [value, setValue] = useState(now);
  const ext = extOf(path);
  const apply = async () => {
    const name = value.trim();
    // У сценария ноды переименовываем саму ноду, файл остаётся «сценарий.md».
    const done = !!name && name !== now && (place ? await rename(dirOf(path), name) : await rename(path, ext ? `${name}.${ext}` : name));
    if (!done) setValue(now);
  };
  return (
    <input
      className="doctitle hd" value={value} aria-label={t('doc.title')} spellCheck={false} onChange={(e) => setValue(e.target.value)} onBlur={() => void apply()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); docs.view?.focus(); }
        if (e.key === 'Escape') { setValue(now); setTimeout(() => docs.view?.focus()); }
      }}
    />
  );
}

/** Полоса над текстом, когда файл нельзя просто сохранить. */
function Trouble({ doc }: { doc: Doc }) {
  const t = useT();
  const p = useDocs((s) => s.info[doc.path]?.problem);
  if (!p) return null;
  // После выбора сразу можно печатать или отменить его через Ctrl+Z.
  const back = () => docs.view?.focus();
  const text = p.kind === 'failed' ? t('trouble.failed', { why: errorText({ code: p.code, detail: '' }) }) : t(`trouble.${p.kind}` as Key);
  return (
    <div className="trouble op" role="alert">
      <span>{text}</span>
      {p.kind === 'conflict' && <button type="button" className="btn small" onClick={() => void docs.takeDisk(doc).then(back, fail)}>{t('trouble.takeDisk')}</button>}
      {p.kind === 'conflict' && <button type="button" className="btn small" onClick={() => void docs.save(doc, true).then(back)}>{t('trouble.keepMine')}</button>}
      {p.kind === 'missing' && <button type="button" className="btn small" onClick={() => void docs.save(doc, true).then(back)}>{t('trouble.saveAgain')}</button>}
      {p.kind === 'missing' && <button type="button" className="btn small" onClick={() => { docs.drop(doc.path); void closeTab(doc.path); }}>{t('tabs.close')}</button>}
      {p.kind === 'failed' && <button type="button" className="btn small" onClick={() => void docs.save(doc)}>{t('trouble.retry')}</button>}
    </div>
  );
}

/** Над сценарием ноды: дорога к схеме и ветви этого момента. */
function NodeHead({ place }: { place: Place }) {
  const t = useT();
  const scheme = useSchemes((s) => s.all.find((x) => x.path === place.scheme));
  const places = useSchemes((s) => s.places);
  const kids = scheme?.nodes.filter((n) => n.parent === place.id).map((n) => ({ ...places.get(n.path)!, path: n.path })).sort((a, b) => a.num.localeCompare(b.num, 'ru', { numeric: true })) ?? [];
  return (
    <div className="nodehead">
      <button type="button" className="btn small" onClick={() => showNode(place)}>{t('graph.back')}</button>
      <span className="mu">{seriesOf(place.scheme)}, {schemeName(place.scheme)}. {place.main ? t('graph.momentN', { n: place.num }) : t('graph.twigN', { n: place.num })}</span>
      {kids.map((k) => <button key={k.id} type="button" className="chip" onClick={() => openScript(k.path)}>{k.num}. {k.name}</button>)}
      <button type="button" className="btn small" onClick={() => { showNode(place); startNode(place.scheme, place.id); }}>{t('graph.twig')}</button>
    </div>
  );
}

function Page({ doc }: { doc: Doc }) {
  const top = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const jump = useApp((s) => s.jump);
  useSchemes((z) => z.places);
  const place = placeOf(doc.path);
  const s = useSettings((z) => z.s);

  useLayoutEffect(() => {
    const view = new EditorView({ state: doc.state, parent: host.current! });
    docs.attach(doc, view);
    const el = scroll.current!;
    el.scrollTop = doc.scroll;
    // Если файл открыли щелчком в дереве, стрелки продолжают ходить по дереву.
    if (!document.activeElement?.closest('.tree, .veil')) view.focus();
    return () => {
      doc.scroll = el.scrollTop;
      docs.detach(doc);
      view.destroy();
    };
  }, [doc]);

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
  }, [s.docSize, s.docWidth, s.docFont, s.spell, s.marks]);

  const changed = useDocs((z) => z.info[doc.path]?.dirty);
  useEffect(() => { if (changed) pin(doc.path); }, [changed, doc]);

  return (
    <div className="page">
      <div ref={top}><Trouble doc={doc} /></div>
      <div ref={scroll} className="scroll" onMouseDown={(e) => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('sheet')) { e.preventDefault(); docs.view?.focus(); } }}>
        <div className={`sheet ${s.docFont === 'mono' ? 'mono' : ''}`} style={{ maxWidth: s.docWidth, fontSize: s.docSize }}>
          {place && <NodeHead place={place} />}
          <Title key={`${doc.path}${place?.name}`} path={doc.path} place={place} />
          <div ref={host} />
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
  useEffect(() => {
    let here = true;
    docs.open(path).then((d) => here && setDoc(d), (e) => here && setBad(errorText(e)));
    return () => { here = false; };
  }, [path]);
  if (bad) return <div className="empty"><h2 className="hd">{nameOf(path)}</h2><p>{bad}</p><button type="button" className="btn" onClick={() => void closeTab(path)}>{t('tabs.close')}</button></div>;
  return doc ? <Page doc={doc} /> : <div className="page" />;
}
