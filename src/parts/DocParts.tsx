import { useState } from 'react';
import { docs, useDocs, type Doc } from '../core/docs';
import { useT, type Key } from '../core/i18n';
import type { Place } from '../core/schemes';
import { closeTab, errorText, fail, rename } from '../core/store';
import { dirOf, extOf, stemOf } from '../core/tree';

/** Имя файла как заголовок. Исправил и нажал Enter — файл переименован. */
export function Title({ path, place }: { path: string; place?: Place }) {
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
export function Trouble({ doc }: { doc: Doc }) {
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
