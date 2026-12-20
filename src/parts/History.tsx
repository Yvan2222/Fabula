import { useCallback, useEffect, useState } from 'react';
import { api } from '../core/api';
import { docs } from '../core/docs';
import { useT } from '../core/i18n';
import { setting } from '../core/settings';
import { confirm, fail, onDisk, restoreTrash, toast, useApp } from '../core/store';
import { dirOf, nameOf, size } from '../core/tree';
import type { Change, Copy, Trashed } from '../core/types';
import { Icon } from '../ui/Icon';
import { iconOf, tintOf } from '../ui/fileLook';

/** «2026-12-20_15-30-05» → дата и время на языке программы. */
const dateOf = (id: string) => {
  const [y, m, d, h, i, s] = id.split(/[-_]/).map(Number) as [number, number, number, number, number, number];
  return new Date(y, m - 1, d, h, i, s);
};

export function CopiesPart() {
  const t = useT();
  const project = useApp((s) => s.project);
  const [list, setList] = useState<Copy[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [look, setLook] = useState<{ path: string; text: string } | null>(null);
  const when = new Intl.DateTimeFormat(t.code, { dateStyle: 'long', timeStyle: 'short' });

  const load = useCallback(() => { if (project) api.copyList().then(setList, fail); }, [project]);
  useEffect(load, [load]);
  const show = async (id: string | null) => {
    setOpen(id);
    setChanges(null);
    setLook(null);
    if (!id) return;
    // Копию сравниваем с тем, что сейчас в редакторе, поэтому сначала сохраняем.
    await docs.flush();
    api.copyChanges(id).then(setChanges, fail);
  };
  const back = async (id: string, only: string[] | null) => {
    const title = only ? t('copies.askOne', { name: nameOf(only[0]!) }) : t('copies.askAll');
    if (!(await confirm({ title, text: t('copies.askText'), ok: t('copies.restore') }))) return;
    try {
      await docs.flush();
      const done = await api.copyRestore(id, only, setting().copies);
      await onDisk(done.length ? done : ['']);
      toast(t.n('toast.restored', done.length));
      load();
      void show(id);
    } catch (e) { fail(e); }
  };
  const make = async () => {
    try {
      await docs.flush();
      toast(t((await api.copyMake(setting().copies)) ? 'copies.made' : 'copies.same'));
      load();
    } catch (e) { fail(e); }
  };

  return (
    <section>
      <div className="sechead"><h2 className="hd">{t('copies.title')}</h2>{project && <button type="button" className="btn small" onClick={() => void make()}>{t('copies.make')}</button>}</div>
      <p className="mu">{t(project ? 'copies.about' : 'copies.noProject')}</p>
      {list.map((c) => (
        <div key={c.id} className="copy">
          <button type="button" className="copyhead" aria-expanded={open === c.id} onClick={() => void show(open === c.id ? null : c.id)}>
            <Icon name="caret" size={10} width={3} turn={open === c.id ? 90 : 0} /><span>{when.format(dateOf(c.id))}</span><small>{t.n('count.files', c.files)}, {size(c.size, t.code)}</small>
          </button>
          {open === c.id && changes && (
            <div className="copybody">
              {changes.length === 0 && <p className="mu">{t('copies.noChanges')}</p>}
              {changes.map((x) => (
                <div key={x.path} className="change">
                  <button type="button" className="link" onClick={() => (look?.path === x.path ? setLook(null) : void api.copyRead(c.id, x.path).then((text) => setLook({ path: x.path, text }), fail))}>
                    <Icon name={iconOf(x.path)} color={tintOf(x.path)} /><span>{nameOf(x.path)}</span><small>{dirOf(x.path)}</small>
                  </button>
                  <small>{t(x.state === 'deleted' ? 'copies.deleted' : 'copies.changed')}</small>
                  <button type="button" className="btn small" onClick={() => void back(c.id, [x.path])}>{t('copies.restore')}</button>
                  {look?.path === x.path && <pre className="oldtext">{look.text || t('copies.emptyFile')}</pre>}
                </div>
              ))}
              {changes.length > 1 && <button type="button" className="btn small" onClick={() => void back(c.id, null)}>{t('copies.restoreAll')}</button>}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

export function TrashPart() {
  const t = useT();
  const project = useApp((s) => s.project);
  const [list, setList] = useState<Trashed[]>([]);
  const when = new Intl.DateTimeFormat(t.code, { dateStyle: 'medium', timeStyle: 'short' });
  const load = useCallback(() => { if (project) api.trashList().then(setList, fail); }, [project]);
  useEffect(load, [load]);
  if (!project) return null;
  const empty = async () => {
    if (!(await confirm({ title: t('trash.askEmpty'), text: t('trash.askEmptyText'), ok: t('trash.empty'), danger: true }))) return;
    await api.trashPurge(null).catch(fail);
    load();
  };
  return (
    <section>
      <div className="sechead"><h2 className="hd">{t('trash.title')}</h2>{list.length > 0 && <button type="button" className="btn small" onClick={() => void empty()}>{t('trash.empty')}</button>}</div>
      {list.length === 0 && <p className="mu">{t('trash.none')}</p>}
      {list.map((x) => (
        <div key={x.id} className="change">
          <span className="link"><Icon name={iconOf(x.path, x.dir)} color={tintOf(x.path)} /><span>{nameOf(x.path)}</span><small>{dirOf(x.path)}</small></span>
          <small>{when.format(x.time)}</small>
          <button type="button" className="btn small" onClick={() => void restoreTrash([x.id]).then(load)}>{t('copies.restore')}</button>
        </div>
      ))}
    </section>
  );
}
