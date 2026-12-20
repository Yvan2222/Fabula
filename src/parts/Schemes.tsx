import { useMemo } from 'react';
import { api } from '../core/api';
import { bounds, edges, model, schemeName, seriesOf, TAB, type Scheme } from '../core/graph';
import { useT } from '../core/i18n';
import { copyScheme, useSchemes } from '../core/schemes';
import { useSetting } from '../core/settings';
import { fail, openFile, prompt, remove, rename, useApp } from '../core/store';
import { Icon } from '../ui/Icon';
import { newScheme, useSeries } from './NewScheme';

/** Уменьшенный вид схемы. */
function Mini({ scheme }: { scheme: Scheme }) {
  const shape = useSetting('lines');
  const { m, lines, box } = useMemo(() => { const x = model(scheme); const l = edges(x, shape), at = l.flatMap((e) => e.points.map(([px, py]) => ({ x: px, y: py, w: 1, h: 1 }))); return { m: x, lines: l, box: bounds([...x.items.values(), ...at]) }; }, [scheme, shape]);
  if (!box) return <svg viewBox="0 0 400 200" aria-hidden="true" />;
  // Маленькую схему не раздуваем: иначе одна нода заняла бы всю карточку.
  const w = Math.max(box.w + 40, 900), h = Math.max(box.h + 40, 420);
  const part = (kind: string) => lines.filter((e) => e.kind === kind).map((e) => e.d).join('');
  const thick = Math.max(w / 400, h / 190);
  return (
    <svg viewBox={`${box.x + box.w / 2 - w / 2} ${box.y + box.h / 2 - h / 2} ${w} ${h}`} aria-hidden="true">
      <path d={part('twig')} className="mtwig" strokeWidth={1.2 * thick} /><path d={part('link')} className="mtwig" strokeWidth={1.2 * thick} strokeDasharray={`${4 * thick} ${3 * thick}`} /><path d={part('main')} className="mline" strokeWidth={2.2 * thick} />
      {[...m.items.values()].map((n) => <rect key={n.id} x={n.x} y={n.y + TAB} width={n.w} height={n.h - TAB} className={n.main ? 'mmain' : 'msmall'} />)}
    </svg>
  );
}

export function SchemeCatalog() {
  const t = useT();
  const all = useSchemes((s) => s.all);
  const series = useSeries();
  const menu = (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, s: Scheme) => {
    e.preventDefault();
    e.stopPropagation();
    const ask = async () => {
      const name = await prompt({ title: t('tree.rename'), ok: t('common.save'), input: { label: t('graph.schemeName'), value: schemeName(s.path) } });
      if (name) await rename(s.path, name);
    };
    useApp.setState({
      menu: {
        x: e.clientX, y: e.clientY,
        items: [
          { name: t('scheme.open'), run: () => openFile(s.path, { pin: true }) },
          { name: t('tree.rename'), line: true, run: () => void ask() },
          { name: t('graph.copy'), run: () => void copyScheme(s.path) },
          { name: t('tree.reveal'), run: () => void api.reveal(s.path).catch(fail) },
          { name: t('tree.delete'), danger: true, line: true, run: () => void remove([s.path]) },
        ],
      },
    });
  };
  return (
    <div className="page scroll plain">
      <div className="catalog">
        <header><h1 className="hd">{t('graph.all')}</h1><button type="button" className="btn main" onClick={() => newScheme()}>{t('scheme.newSeries')}</button></header>
        {!series.length && <p className="mu lead">{t('scheme.none')}</p>}
        {series.map((x) => {
          const list = all.filter((s) => seriesOf(s.path) === x).sort((a, b) => a.path.localeCompare(b.path, 'ru', { numeric: true }));
          return (
            <section key={x}>
              <div className="sechead"><h2 className="hd">{x}</h2><span className="mu">{t.n('count.schemes', list.length)}</span></div>
              <div className="cards">
                {list.map((s) => {
                  const mains = s.nodes.filter((n) => !n.parent).length;
                  return (
                    <div key={s.path} className="schemecard" onContextMenu={(e) => menu(e, s)}>
                      <button type="button" onClick={() => openFile(s.path, { pin: true })} aria-label={`${x}, ${schemeName(s.path)}`}>
                        <span className="cardtab">{schemeName(s.path)}</span>
                        <span className="cardbody"><Mini scheme={s} /><small>{t.n('count.moments', mains)}, {t.n('count.twigs', s.nodes.length - mains)}</small></span>
                      </button>
                      <button type="button" className="ib more" aria-label={t('scheme.menu', { name: schemeName(s.path) })} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); menu({ clientX: r.left, clientY: r.bottom, preventDefault() {}, stopPropagation() {} }, s); }}><Icon name="dots" size={17} /></button>
                    </div>
                  );
                })}
                <button type="button" className="addcard" onClick={() => newScheme(x)}><Icon name="plus" size={22} /><span>{t('graph.new')}</span></button>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
