import { useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../core/i18n';
import { dismiss, useApp, type Ask } from '../core/store';
import { Icon } from './Icon';
import { Frame, Modal } from './kit';

/** Меню правой кнопки. */
export function MenuLayer() {
  const menu = useApp((s) => s.menu);
  const box = useRef<HTMLDivElement>(null);
  const chosen = useRef(false);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const close = () => useApp.setState({ menu: null });
  useLayoutEffect(() => {
    if (!menu) return;
    const r = box.current!.getBoundingClientRect();
    setAt({ x: Math.max(6, Math.min(menu.x, innerWidth - r.width - 6)), y: Math.max(6, Math.min(menu.y, innerHeight - r.height - 6)) });
    const before = document.activeElement as HTMLElement | null;
    chosen.current = false;
    box.current!.querySelector('button')?.focus();
    const off = (e: PointerEvent) => !box.current?.contains(e.target as Node) && close();
    addEventListener('pointerdown', off, true);
    addEventListener('blur', close);
    return () => {
      removeEventListener('pointerdown', off, true);
      removeEventListener('blur', close);
      // Выбранный пункт мог открыть строку ввода: тогда фокус уже у неё.
      if (!chosen.current) before?.focus?.();
      else requestAnimationFrame(() => document.activeElement === document.body && before?.focus?.());
    };
  }, [menu]);
  if (!menu) return null;
  return (
    <div
      ref={box} role="menu" className="menu op" style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => {
        const list = [...box.current!.querySelectorAll('button')];
        const i = list.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === 'Escape') close();
        else if (e.key === 'ArrowDown') list[(i + 1) % list.length]?.focus();
        else if (e.key === 'ArrowUp') list[(i - 1 + list.length) % list.length]?.focus();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <Frame className="menubox">
        {menu.items.map((m) => (
          <button key={m.name} type="button" role="menuitem" className={`${m.line ? 'line' : ''} ${m.danger ? 'danger' : ''}`} onClick={() => { chosen.current = true; close(); m.run(); }}>
            <span>{m.name}</span>{m.keys && <kbd>{m.keys}</kbd>}
          </button>
        ))}
      </Frame>
    </div>
  );
}

/** Вопрос с ответом «да» или со строкой ввода. */
export function AskLayer() {
  const ask = useApp((s) => s.ask);
  return ask && <AskBox key={ask.title} ask={ask} />;
}

function AskBox({ ask }: { ask: Ask }) {
  const t = useT();
  const [value, setValue] = useState(ask.input?.value ?? '');
  const bad = ask.input?.check?.(value) ?? '';
  return (
    <Modal title={ask.title} close={() => ask.done(null)}>
      <form onSubmit={(e) => { e.preventDefault(); if (!ask.input || (value.trim() && !bad)) ask.done(value.trim()); }}>
        {ask.text && <p>{ask.text}</p>}
        {ask.input && <label className="field">{ask.input.label}<input data-first value={value} onChange={(e) => setValue(e.target.value)} onFocus={(e) => e.target.select()} /></label>}
        {bad && <p className="bad">{bad}</p>}
        <div className="acts">
          <button type="button" className="btn" data-first={ask.danger ? '' : undefined} onClick={() => ask.done(null)}>{t('common.cancel')}</button>
          <button type="submit" className={`btn main ${ask.danger ? 'danger' : ''}`} data-first={ask.danger || ask.input ? undefined : ''}>{ask.ok}</button>
        </div>
      </form>
    </Modal>
  );
}

export function ToastLayer() {
  const toasts = useApp((s) => s.toasts);
  const t = useT();
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((x) => (
        <div key={x.id} className={`toast op ${x.bad ? 'bad' : ''}`}>
          <span>{x.text}</span>
          {x.action && <button type="button" className="btn small" onClick={() => { dismiss(x.id); x.action!.run(); }}>{x.action.name}</button>}
          <button type="button" className="ib" aria-label={t('common.close')} onClick={() => dismiss(x.id)}><Icon name="close" size={14} /></button>
        </div>
      ))}
    </div>
  );
}
