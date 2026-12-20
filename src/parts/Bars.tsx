import { useDocs } from '../core/docs';
import { useT } from '../core/i18n';
import { useSetting, useSettings } from '../core/settings';
import { useApp } from '../core/store';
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
      <IconButton icon="gear" size={22} className="last" label={tip(t('set.title'), keys.settings)} onClick={() => useApp.setState({ section: 'look' })} />
    </nav>
  );
}

export function Status() {
  const t = useT();
  const active = useApp((s) => s.active);
  const busy = useApp((s) => s.busy);
  const info = useDocs((s) => (active ? s.info[active] : undefined));
  return (
    <footer className="status">
      <span className="where">{active?.split('/').join(' / ')}</span>
      {busy && <span>{t('status.busy')}</span>}
      {info && <span>{t.n('count.words', info.words)}</span>}
      {info && <span>{t.n('count.chars', info.chars)}</span>}
      {info && info.encoding !== 'UTF-8' && <span title={t('status.encodingHint')}>{info.encoding}</span>}
      {info && <span className={info.problem ? 'bad' : ''}>{t(info.problem ? 'status.trouble' : info.saving ? 'status.saving' : info.dirty ? 'status.dirty' : 'status.saved')}</span>}
    </footer>
  );
}
