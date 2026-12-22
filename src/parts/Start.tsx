import { open } from '@tauri-apps/plugin-dialog';
import { useState } from 'react';
import { tr, useT } from '../core/i18n';
import { useSetting, useSettings } from '../core/settings';
import { createProject, fail, openProject, useApp } from '../core/store';
import { Icon } from '../ui/Icon';
import { Frame, IconButton, Modal } from '../ui/kit';
import { create } from 'zustand';
import { AppIcon, Wordmark, wordPaths } from './Logo';

export async function askFolder() {
  try {
    const path = await open({ directory: true, title: tr()('start.open') });
    if (path) await openProject(path);
  } catch (e) {
    fail(e);
  }
}

const useNew = create<{ on: boolean }>(() => ({ on: false }));
export const newProject = () => useNew.setState({ on: true });

/** Окно нового проекта: название и место. */
export function NewProjectLayer() {
  return useNew((s) => s.on) && <NewProject />;
}

function NewProject() {
  const t = useT();
  const busy = useApp((s) => s.busy);
  const recent = useSetting('recent');
  const [name, setName] = useState(t('new.example'));
  // Рядом с прошлым проектом: чаще всего все они лежат в одном месте.
  const [where, setWhere] = useState(recent[0]?.path.replace(/[\\/][^\\/]+[\\/]?$/, '') ?? '');
  const close = () => useNew.setState({ on: false });
  const choose = async () => {
    const path = await open({ directory: true, title: t('new.where'), defaultPath: where || undefined }).catch(() => null);
    if (path) setWhere(path);
  };
  return (
    <Modal title={t('new.title')} close={close}>
      <form onSubmit={async (e) => { e.preventDefault(); if (name.trim() && where && (await createProject(where, name.trim()))) close(); }}>
        <label className="field">{t('new.name')}<input data-first value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.target.select()} /></label>
        <div className="field">{t('new.where')}
          <div className="wherebox"><span className={where ? '' : 'mu'}>{where || t('new.noWhere')}</span><button type="button" className="btn small" onClick={() => void choose()}>{t('new.choose')}</button></div>
        </div>
        <p className="mu">{t('new.about')}</p>
        <div className="acts"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button><button type="submit" className="btn main" disabled={!name.trim() || !where || busy}>{t('new.create')}</button></div>
      </form>
    </Modal>
  );
}

/** Линия сюжета под названием: главные моменты и ветви, как на будущей схеме. */
function Story() {
  const main = [[-30, 70], [215, 40], [450, 84], [690, 52], [930, 90]] as const;
  const twigs = [[120, 178, 0], [290, 190, 1], [400, 170, 1], [560, 196, 2], [780, 178, 3], [885, 200, 3]] as const;
  return (
    <svg className="story" viewBox="0 0 1000 240" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      {twigs.map(([x, y, i]) => <path key={x} d={`M${main[i]![0] + 46} ${main[i]![1] + 36}C${main[i]![0] + 46} ${y - 30} ${x + 30} ${main[i]![1] + 80} ${x + 30} ${y}`} />)}
      <path d={main.map(([x, y], i) => (i ? `C${x - 80} ${main[i - 1]![1] + 18} ${x - 80} ${y + 18} ${x} ${y + 18}` : `M${x} ${y + 18}`)).join('')} className="line" />
      {twigs.map(([x, y]) => <rect key={x} x={x} y={y} width="60" height="26" />)}
      {main.map(([x, y]) => <rect key={x} x={x} y={y} width="92" height="36" className="big" />)}
    </svg>
  );
}

export function Start() {
  const t = useT();
  const recent = useSetting('recent');
  return (
    <main className="start">
      <Story />
      <div className="hello">
        <div className="brand">
          <AppIcon size={112} />
          <h1 className="hd">{wordPaths(t('app.name')) ? <Wordmark text={t('app.name')} unit={7} /> : t('app.name')}</h1>
        </div>
        <p>{t('start.about')}</p>
        <div className="acts">
          <button type="button" className="btn main big" onClick={() => void askFolder()}>{t('start.open')}</button>
          <button type="button" className="btn big" onClick={newProject}>{t('start.new')}</button>
        </div>
      </div>
      {recent.length > 0 && (
        <div className="recent op">
          <Frame className="pad">
            <h2 className="hd">{t('start.recent')}</h2>
            <div className="dv" />
            {recent.map((r) => (
              <div key={r.path} className="recentrow">
                <button type="button" onClick={() => void openProject(r.path)}><Icon name="folder" size={18} color="var(--acc)" /><span><b>{r.name}</b><small>{r.path}</small></span></button>
                <IconButton icon="close" size={13} label={t('start.forget', { name: r.name })} onClick={() => useSettings.getState().set({ recent: recent.filter((x) => x !== r) })} />
              </div>
            ))}
          </Frame>
        </div>
      )}
    </main>
  );
}
