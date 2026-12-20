import { useDocs } from '../core/docs';
import { useT } from '../core/i18n';
import { CATALOG } from '../core/graph';
import { openCatalog, useSchemes } from '../core/schemes';
import { useSetting, useSettings } from '../core/settings';
import { useApp } from '../core/store';
import { cardOf, openWorld, useWorld, WORLD } from '../core/world';
import { IconButton } from '../ui/kit';

export function Rail() {
  const t = useT();
  const project = useApp((s) => s.project);
  const keys = useSetting('keys');
  const tree = useSetting('treeOpen');
  const tip = (text: string, combo: string) => (combo ? `${text}  ${combo}` : text);
  return (
    <nav className="rail" aria-label={t('rail.label')}>
      {project && <IconButton icon="files" size={22} on={tree} label={tip(t('rail.tree'), keys.tree)} onClick={() => useSettings.getState().set({ treeOpen: !tree })} />}
      {project && <IconButton icon="search" size={22} label={tip(t('find.title'), keys.find)} onClick={() => useApp.setState({ palette: true })} />}
      {project && <IconButton icon="grid" size={22} label={t('graph.all')} onClick={openCatalog} />}
      {project && <IconButton icon="globe" size={22} label={t('world.title')} onClick={() => openWorld()} />}
      <IconButton icon="gear" size={22} className="last" label={tip(t('set.title'), keys.settings)} onClick={() => useApp.setState({ section: 'look' })} />
    </nav>
  );
}

export function Status() {
  const t = useT();
  const active = useApp((s) => s.active);
  const busy = useApp((s) => s.busy);
  const info = useDocs((s) => (active ? s.info[active] : undefined));
  const scheme = useSchemes((s) => s.all.find((x) => x.path === active));
  const saving = useSchemes((s) => s.saving);
  const card = useWorld((s) => cardOf(active) && s.all.find((c) => c === cardOf(active)));
  const writing = useWorld((s) => s.saving);
  const mains = scheme?.nodes.filter((n) => !n.parent).length ?? 0;
  return (
    <footer className="status">
      <span className="where">{active === CATALOG ? t('graph.all') : active === WORLD ? t('world.title') : (card?.path ?? active)?.split('/').join(' / ')}</span>
      {busy && <span>{t('status.busy')}</span>}
      {scheme && <span>{t.n('count.moments', mains)}</span>}
      {scheme && <span>{t.n('count.twigs', scheme.nodes.length - mains)}</span>}
      {scheme && <span>{t(saving ? 'status.saving' : 'status.saved')}</span>}
      {info && <span>{t.n('count.words', info.words)}</span>}
      {info && <span>{t.n('count.chars', info.chars)}</span>}
      {info && info.encoding !== 'UTF-8' && <span title={t('status.encodingHint')}>{info.encoding}</span>}
      {info && <span className={info.problem ? 'bad' : ''}>{t(info.problem ? 'status.trouble' : info.saving || (card && writing) ? 'status.saving' : info.dirty ? 'status.dirty' : 'status.saved')}</span>}
    </footer>
  );
}
