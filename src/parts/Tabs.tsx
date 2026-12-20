import { useEffect, useRef, type PointerEvent as ReactPointer } from 'react';
import { api } from '../core/api';
import { useDocs } from '../core/docs';
import { CATALOG, schemeName, seriesOf } from '../core/graph';
import { tr, useT } from '../core/i18n';
import { isScheme, placeOf, useSchemes } from '../core/schemes';
import { setting } from '../core/settings';
import { closeTab, closeTabs, fail, openFile, pin, reveal, useApp } from '../core/store';
import { dirOf, extOf, nameOf, stemOf } from '../core/tree';
import { cardOf, colourOf, sectionOf, useWorld, WORLD } from '../core/world';
import { Icon, type IconName } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';
import { focusView } from './Tree';

const label = (path: string) => placeOf(path)?.name ?? cardOf(path)?.name ?? (path === CATALOG ? tr()('graph.all') : path === WORLD ? tr()('world.title') : extOf(path) === 'md' ? stemOf(path) : nameOf(path));
const icon = (path: string): IconName => (path === CATALOG ? 'grid' : path === WORLD ? 'globe' : cardOf(path) ? 'card' : isScheme(path) ? 'graph' : iconOf(path));
const tint = (path: string) => { const card = cardOf(path); return path === CATALOG ? 'var(--acc)' : path === WORLD ? 'var(--world)' : card ? colourOf(card) : tintOf(path); };

export function Tabs() {
  const t = useT();
  const tabs = useApp((s) => s.tabs);
  const active = useApp((s) => s.active);
  const info = useDocs((s) => s.info);
  useSchemes((s) => s.places);
  useWorld((s) => s.all);
  const bar = useRef<HTMLDivElement>(null);
  // Скобки важны: новый Edge возвращает из scrollIntoView обещание, а React принял бы его за функцию уборки.
  useEffect(() => {
    bar.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs.length]);
  if (!tabs.length) return null;

  // Две вкладки с одним именем различаем по папке.
  const same = (path: string) => tabs.some((x) => x.path !== path && label(x.path) === label(path));

  const where = (path: string) => { const p = placeOf(path); return p ? schemeName(p.scheme) : isScheme(path) ? seriesOf(path) : cardOf(path) ? sectionOf(path) : dirOf(path) || '/'; };

  const press = (e: ReactPointer, path: string) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.tabx')) return;
    openFile(path);
    const start = e.clientX;
    let on = false;
    const go = (m: PointerEvent) => {
      if (!on && Math.abs(m.clientX - start) < 8) return;
      on = true;
      const hit = [...bar.current!.children].find((c) => { const r = c.getBoundingClientRect(); return m.clientX >= r.left && m.clientX < r.right; }) as HTMLElement | undefined;
      const to = hit?.dataset.path;
      if (!to || to === path) return;
      useApp.setState((s) => {
        const a = s.tabs.findIndex((x) => x.path === path), b = s.tabs.findIndex((x) => x.path === to);
        if (a < 0 || b < 0) return s;
        const next = [...s.tabs];
        next.splice(b, 0, ...next.splice(a, 1));
        return { tabs: next };
      });
    };
    const up = () => { removeEventListener('pointermove', go); removeEventListener('pointerup', up); };
    addEventListener('pointermove', go);
    addEventListener('pointerup', up);
  };

  return (
    <div className="tabs" role="tablist" aria-label={t('tabs.label')} ref={bar} onWheel={(e) => { if (!e.deltaX) bar.current!.scrollLeft += e.deltaY; }}>
      {tabs.map(({ path, pinned }) => (
        <div
          key={path} role="tab" data-path={path} aria-selected={active === path} tabIndex={active === path ? 0 : -1} title={path === CATALOG || path === WORLD ? undefined : path} className={`tab ${pinned ? '' : 'peek'}`}
          onPointerDown={(e) => press(e, path)} onDoubleClick={() => pin(path)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') openFile(path); }}
          onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) focusView(); }}
          onAuxClick={(e) => e.button === 1 && void closeTab(path)}
          onContextMenu={(e) => {
            e.preventDefault();
            useApp.setState({
              menu: {
                x: e.clientX, y: e.clientY,
                items: [
                  { name: t('tabs.close'), keys: setting().keys.closeTab, run: () => void closeTab(path) },
                  { name: t('tabs.closeOthers'), run: () => void closeTabs((p) => p === path) },
                  { name: t('tabs.closeAll'), run: () => void closeTabs(() => false) },
                  ...(path === CATALOG || path === WORLD ? [] : [
                    { name: t('tabs.inTree'), line: true, run: () => { reveal(path); useApp.setState({ picked: [path] }); } },
                    { name: t('tree.reveal'), run: () => void api.reveal(path).catch(fail) },
                  ]),
                ],
              },
            });
          }}
        >
          <Icon name={icon(path)} size={15} color={tint(path)} />
          <span>{label(path)}{same(path) && <small> {where(path)}</small>}</span>
          <button type="button" className={`tabx ${info[path]?.dirty ? 'dirty' : ''}`} tabIndex={-1} aria-label={t('tabs.closeOne', { name: nameOf(path) })} onClick={(e) => { e.stopPropagation(); void closeTab(path); }}>
            <Icon name="close" size={13} width={2.2} />
          </button>
        </div>
      ))}
    </div>
  );
}
