import { useRef, useState } from 'react';
import { create } from 'zustand';
import { useT } from '../core/i18n';
import { seriesOf } from '../core/graph';
import { createScheme, useSchemes } from '../core/schemes';
import { useApp } from '../core/store';
import { Modal } from '../ui/kit';

const useNew = create<{ series: string | null }>(() => ({ series: null }));
/** Открывает окно новой схемы. Пустая серия означает, что её ещё нужно назвать. */
export const newScheme = (series = '') => useNew.setState({ series });

/** Серии проекта: папки внутри «Схемы», даже если схем в них ещё нет. */
export function useSeries(): string[] {
  const all = useSchemes((s) => s.all);
  const entries = useApp((s) => s.entries);
  const paths = new Set(all.map((s) => s.path));
  const own = entries.filter((e) => e.dir && /^Схемы\/[^/]+$/.test(e.path) && !paths.has(e.path)).map((e) => e.path.slice('Схемы/'.length));
  return [...new Set([...all.map((s) => seriesOf(s.path)).filter(Boolean), ...own])].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }));
}

export function NewSchemeLayer() {
  const series = useNew((s) => s.series);
  return series !== null && <Form start={series} />;
}

function Form({ start }: { start: string }) {
  const t = useT();
  const list = useSeries();
  const all = useSchemes((s) => s.all);
  const [series, setSeries] = useState(start || (list.length ? '' : t('scheme.firstSeries')));
  const suggest = (x: string) => {
    const n = all.filter((s) => seriesOf(s.path) === x).length;
    return n ? t('scheme.variant', { n: n + 1 }) : t('scheme.mainLine');
  };
  const [name, setName] = useState<string | null>(null);
  const title = name ?? suggest(series.trim());
  const close = () => useNew.setState({ series: null });
  const made = useRef(false);
  return (
    <Modal title={t('graph.new')} close={close} next={() => (made.current ? document.querySelector<HTMLElement>('.graph') : null)}>
      <form onSubmit={async (e) => { e.preventDefault(); if (series.trim() && title.trim() && (await createScheme(series, title))) { made.current = true; close(); } }}>
        <label className="field">{t('scheme.series')}<input data-first={start ? undefined : ''} value={series} onChange={(e) => setSeries(e.target.value)} onFocus={(e) => e.target.select()} placeholder={t('scheme.seriesPlace')} /></label>
        {list.length > 0 && <div className="chips">{list.map((x) => <button key={x} type="button" aria-pressed={x === series} onClick={() => setSeries(x)}>{x}</button>)}</div>}
        <label className="field">{t('graph.schemeName')}<input data-first={start ? '' : undefined} value={title} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <p className="mu">{t('scheme.about')}</p>
        <div className="acts"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button><button type="submit" className="btn main" disabled={!series.trim() || !title.trim()}>{t('scheme.create')}</button></div>
      </form>
    </Modal>
  );
}
