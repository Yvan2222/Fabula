import { useEffect, useRef, useState } from 'react';
import { useT } from '../core/i18n';
import { clock } from '../core/player';
import { keepNote, record, RecordError, type Recording } from '../core/record';
import { fail } from '../core/store';
import { Icon } from '../ui/Icon';

/**
 * Запись аудиозаметки: начинается сразу, «Готово» сохраняет файл в «Аудио/Заметки» и отдаёт его путь,
 * «Отмена» выбрасывает. Если компонент убрали посреди записи, запись тоже выбрасывается.
 */
export function Recorder({ title, done, cancel }: { title: string; done: (path: string) => void; cancel: () => void }) {
  const t = useT();
  const rec = useRef<Recording | null>(null);
  const [state, setState] = useState<'ask' | 'on' | 'save' | 'denied' | 'nomic' | 'failed'>('ask');
  const [, tick] = useState(0);
  useEffect(() => {
    let alive = true;
    record().then((r) => { if (alive) { rec.current = r; setState('on'); } else r.cancel(); }, (e) => { if (alive) setState(e instanceof RecordError ? e.fault : 'failed'); });
    const timer = setInterval(() => tick((n) => n + 1), 150);
    return () => { alive = false; clearInterval(timer); rec.current?.cancel(); };
  }, []);
  const finish = async () => {
    const r = rec.current;
    if (!r) return;
    rec.current = null;
    setState('save');
    try { done(await keepNote(await r.stop(), title)); } catch (e) { fail(e); cancel(); }
  };
  const r = rec.current;
  if (state === 'denied' || state === 'nomic' || state === 'failed') {
    return (
      <div className="recorder bad" role="alert">
        <Icon name="mic" size={16} />
        <span>{t(`rec.${state}`)}</span>
        <button type="button" className="btn small" onClick={cancel}>{t('common.close')}</button>
      </div>
    );
  }
  const seconds = r ? Math.floor((Date.now() - r.started) / 1000) : 0;
  return (
    <div className="recorder" role="group" aria-label={t('rec.title')}>
      <span className={`recdot ${state === 'on' ? 'on' : ''}`} aria-hidden="true" />
      <span className="rectime" aria-live="off">{state === 'ask' ? t('rec.asking') : state === 'save' ? t('rec.saving') : `${t('rec.on')} · ${clock(seconds)}`}</span>
      <span className="reclevel" aria-hidden="true"><i style={{ width: `${Math.min(100, (r?.level() ?? 0) * 140)}%` }} /></span>
      <button type="button" className="btn small main" disabled={state !== 'on'} onClick={() => void finish()}>{t('rec.done')}</button>
      <button type="button" className="btn small" onClick={cancel}>{t('common.cancel')}</button>
    </div>
  );
}
