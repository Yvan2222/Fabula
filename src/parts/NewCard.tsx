import { useState } from 'react';
import { create } from 'zustand';
import { api } from '../core/api';
import { tr, useT } from '../core/i18n';
import { bringTo } from '../core/node';
import { fail, prompt, refresh, useApp } from '../core/store';
import { createCard, HOME, linkModels, openCard, sections, useWorld } from '../core/world';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/kit';

/** Заготовка карточки. `files` принесли из Проводника, `linked` уже лежат в проекте. */
interface Blank { section: string; name: string; files: string[]; linked: string[] }
const useBlank = create<{ now: Blank | null }>(() => ({ now: null }));
export const newCard = (b: Partial<Blank> = {}) => useBlank.setState({ now: { section: useWorld.getState().section || 'Персонажи', name: '', files: [], linked: [], ...b } });

/** Новый раздел мира: папка рядом с «Персонажами». */
export async function newSection(): Promise<string | null> {
  const t = tr();
  const name = await prompt({ title: t('world.newSection'), text: t('world.newSectionText'), ok: t('common.create'), input: { label: t('graph.name'), value: '' } });
  if (!name?.trim()) return null;
  try {
    await api.make(HOME, name.trim(), true);
    await refresh();
    return name.trim();
  } catch (e) {
    fail(e);
    return null;
  }
}

export function NewCardLayer() {
  const now = useBlank((s) => s.now);
  return now && <Box blank={now} />;
}
function Box({ blank }: { blank: Blank }) {
  const t = useT();
  const entries = useApp((s) => s.entries);
  const [name, setName] = useState(blank.name);
  const [section, setSection] = useState(blank.section);
  const [busy, setBusy] = useState(false);
  const close = () => useBlank.setState({ now: null });
  const files = [...blank.files, ...blank.linked].map((f) => f.replaceAll('\\', '/').split('/').pop()!);
  const done = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const card = await createCard(section, name.trim());
    if (!card) return setBusy(false);
    close();
    openCard(card.path);
    if (blank.files.length) await bringTo({ path: card.path, name: card.name }, blank.files, null);
    if (blank.linked.length) linkModels(card.path, blank.linked);
  };
  return (
    <Modal title={t('card.new')} close={close} next={() => document.querySelector<HTMLElement>('.cardpage .cm-content')}>
      <form onSubmit={(e) => { e.preventDefault(); void done(); }}>
        <label className="field">{t('graph.name')}<input data-first value={name} maxLength={160} spellCheck={false} onChange={(e) => setName(e.target.value)} /></label>
        <div className="field">{t('world.section')}</div>
        <div className="chips" role="group" aria-label={t('world.section')}>
          {sections(entries).map((s) => <button key={s} type="button" aria-pressed={s === section} onClick={() => setSection(s)}>{s}</button>)}
          <button type="button" onClick={() => void newSection().then((s) => s && setSection(s))}><Icon name="plus" size={12} width={2.4} /> {t('world.newSection')}</button>
        </div>
        {files.length > 0 && <p className="partnote newfiles">{t('card.files', { files: files.slice(0, 4).join(', ') + (files.length > 4 ? '…' : '') })}</p>}
        <div className="acts"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button><button type="submit" className="btn main" disabled={!name.trim() || busy}>{t('common.create')}</button></div>
      </form>
    </Modal>
  );
}
