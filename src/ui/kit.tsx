import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import { useT } from '../core/i18n';
import { Icon, type IconName } from './Icon';

/* Искры на рамке: место, задержка и время полёта подобраны так, чтобы повтор не бросался в глаза. */
const EMBERS = [[8, 0, 4.2], [21, 1.7, 3.6], [37, 3.1, 4.8], [52, 0.9, 3.9], [66, 2.4, 4.4], [81, 3.8, 3.5], [93, 1.3, 4.6]] as const;

export function Frame({ children, className = '', style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`fr ${className}`} style={style}>
      {EMBERS.map(([left, delay, time]) => (
        <i key={left} aria-hidden="true" className="amb em" style={{ left: `${left}%`, animationDelay: `${delay}s`, animationDuration: `${time}s` }} />
      ))}
      <i aria-hidden="true" className="amb sh" />
      {children}
    </div>
  );
}

const FOCUSABLE = 'button:not(:disabled),input:not(:disabled),textarea,select,a[href],[tabindex="0"]';

/** Окно поверх программы. Держит фокус внутри и возвращает его назад, а с `next` — туда, где человек продолжит работу. */
export function Modal({ title, close, children, wide, next }: { title: string; close: () => void; children: ReactNode; wide?: boolean; next?: () => HTMLElement | null }) {
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const to = useRef(next);
  to.current = next;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current!;
    (el.querySelector<HTMLElement>('[data-first]') ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    return () => (to.current?.() ?? before)?.focus?.({ preventScroll: true });
  }, []);
  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={`modal op ${wide ? 'wide' : ''}`}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            close();
          }
          if (e.key !== 'Tab') return;
          const list = [...box.current!.querySelectorAll<HTMLElement>(FOCUSABLE)];
          const edge = e.shiftKey ? list[0] : list.at(-1);
          if (document.activeElement === edge || document.activeElement === box.current) {
            e.preventDefault();
            (e.shiftKey ? list.at(-1) : list[0])?.focus();
          }
        }}
      >
        <Frame className="pad">
          <h2 id={id} className="hd">{title}</h2>
          <div className="dv" />
          {children}
        </Frame>
      </div>
    </div>
  );
}

export function IconButton({ icon, label, onClick, on, size = 18, className = '' }: { icon: IconName; label: string; onClick: () => void; on?: boolean; size?: number; className?: string }) {
  return (
    <button type="button" className={`ib ${className}`} aria-label={label} title={label} aria-pressed={on} onClick={onClick}>
      <Icon name={icon} size={size} width={1.7} />
    </button>
  );
}

/* Строки настроек */

export function Row({ name, hint, children }: { name: string; hint?: string; children: ReactNode }) {
  return (
    <div className="setrow">
      <div className="settext"><div>{name}</div>{hint && <small>{hint}</small>}</div>
      {children}
    </div>
  );
}

export function Switch({ name, hint, on, set }: { name: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <Row name={name} hint={hint}>
      <button type="button" role="switch" aria-checked={on} aria-label={name} className="switch" onClick={() => set(!on)}><span /></button>
    </Row>
  );
}

export function Choice<T extends string>({ name, hint, value, list, set }: { name: string; hint?: string; value: T; list: readonly (readonly [T, string])[]; set: (v: T) => void }) {
  return (
    <Row name={name} hint={hint}>
      <div className="choice" role="group" aria-label={name}>
        {list.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => set(id)}>{text}</button>)}
      </div>
    </Row>
  );
}

export function Range({ name, hint, value, range, unit, set }: { name: string; hint?: string; value: number; range: readonly [number, number, number]; unit: string; set: (v: number) => void }) {
  const code = useT().code;
  return (
    <Row name={name} hint={hint}>
      <div className="range">
        <input type="range" aria-label={name} min={range[0]} max={range[1]} step={range[2]} value={value} onChange={(e) => set(Number(e.target.value))} />
        <output>{value.toLocaleString(code)}{unit}</output>
      </div>
    </Row>
  );
}
