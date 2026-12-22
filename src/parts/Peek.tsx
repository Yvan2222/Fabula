import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../core/api';
import { docs } from '../core/docs';
import { excerpt } from '../core/excerpt';
import { overlap, SCRIPT, type Box, type Item as NodeItem } from '../core/graph';
import { useT } from '../core/i18n';
import { indexOf, type Shelf } from '../core/pins';
import { useApp } from '../core/store';
import { findCard, useWorld } from '../core/world';
import { Frame } from '../ui/kit';
import { CardLink } from './CardTip';
import { BoardLoop, openLight, Thumb } from './Media';

/** Начало сценария ноды. Если он открыт и не сохранён, берём живой текст. */
const texts = new Map<string, { time: number; text: string }>();
function useBegin(dir: string): string | null {
  const path = `${dir}/${SCRIPT}`;
  const time = useApp((s) => indexOf(s.entries).at.get(path)?.time ?? 0);
  const [text, setText] = useState<string | null>(() => docs.get(path)?.state.doc.toString() ?? (texts.get(path)?.time === time ? texts.get(path)!.text : null));
  useEffect(() => {
    const open = docs.get(path)?.state.doc.toString();
    if (open !== undefined) return setText(open);
    const have = texts.get(path);
    if (have?.time === time) return setText(have.text);
    let here = true;
    api.read(path).then((d) => { texts.set(path, { time, text: d.text }); if (here) setText(d.text); }, () => here && setText(''));
    return () => { here = false; };
  }, [path, time]);
  return text === null ? null : excerpt(text);
}

/** Мини-обзор ноды: слева раскадровка и до четырёх референсов, справа начало сценария. */
export function Peek({ node, things, spot, room, pinned, twig, role, open, enter, leave }: {
  node: Pick<NodeItem, 'path' | 'name' | 'note' | 'pins'>; things: Shelf; spot: Box; room: { w: number; h: number }; pinned: boolean;
  /** Ответвить от ноды можно только на схеме: из текста кнопки нет. */
  twig?: () => void; role: { name: string; run: () => void } | null; open: () => void; enter: () => void; leave: () => void;
}) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 470, h: 250 });
  const text = useBegin(node.path);
  useLayoutEffect(() => {
    const el = box.current!;
    const read = () => setSize((s) => (s.w === el.offsetWidth && s.h === el.offsetHeight ? s : { w: el.offsetWidth, h: el.offsetHeight }));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const board = node.pins.peek ? things.boards.find((b) => !b.missing) : undefined;
  const refs = things.refs.filter((r) => !r.missing);
  const few = refs.slice(0, board ? 2 : 4);
  const cards = useWorld((s) => s.all);
  const cast = node.pins.cards.map((p) => findCard(p, cards)).filter((c) => c !== undefined);

  // Встаём рядом с нодой, не накрывая её: снизу, сверху, справа, слева. Если не помещается нигде, прижимаемся к краю.
  const { w, h } = size, gap = 12;
  const mid = (a: number, len: number, all: number) => Math.max(8, Math.min(all - len - 8, a));
  const cx = mid(spot.x + spot.w / 2 - w / 2, w, room.w), cy = mid(spot.y + spot.h / 2 - h / 2, h, room.h);
  const places = [{ x: cx, y: spot.y + spot.h + gap }, { x: cx, y: spot.y - h - gap }, { x: spot.x + spot.w + gap, y: cy }, { x: spot.x - w - gap, y: cy }];
  const fits = places.find((p) => p.x >= 4 && p.y >= 4 && p.x + w <= room.w - 4 && p.y + h <= room.h - 4);
  const free = (p: { x: number; y: number }) => !overlap({ ...p, w, h }, spot);
  const edge = [{ x: cx, y: mid(spot.y + spot.h + gap, h, room.h) }, { x: cx, y: mid(spot.y - h - gap, h, room.h) }, { x: mid(spot.x + spot.w + gap, w, room.w), y: cy }, { x: mid(spot.x - w - gap, w, room.w), y: cy }];
  const at = fits ?? edge.find(free) ?? edge[0]!;

  return (
    <div
      ref={box} className={`glance ${pinned ? 'pinned' : ''}`} style={{ left: at.x, top: at.y }} role="group" aria-label={node.name} onPointerEnter={enter} onPointerLeave={leave}
      onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
    >
      <div className="op"><Frame className="peekbox">
        <div className="peekin">
          <div className="peekpics">
            {board && <button type="button" className="peekboard" aria-label={t('node.big')} onClick={() => openLight([{ path: board.path, fps: board.fps }], 0)}><BoardLoop key={board.path} path={board.path} fps={board.fps} /></button>}
            {few.length > 0 && <div className={few.length === 1 && !board ? 'solo' : ''}>{few.map((r, i) => <button key={r.pin} type="button" aria-label={t('node.big')} onClick={() => openLight(refs.map((x) => ({ path: x.path })), i)}><Thumb path={r.path} /></button>)}</div>}
            {!board && !few.length && <p>{t('node.noRefs')}</p>}
          </div>
          <div className="peektext">
            <h3 className="hd">{node.name}</h3>
            {node.note && <p className="note">{node.note}</p>}
            <p className="begin">{text === null ? '' : text || t('node.noText')}</p>
          </div>
        </div>
        {cast.length > 0 && <div className="peekcast" aria-label={t('node.cards')}>{cast.map((c) => <CardLink key={c.path} card={c} />)}</div>}
        <div className="dv" />
        <div className="peekbar">
          {twig && <button type="button" className="btn small" onClick={twig}>{t('graph.twig')}</button>}
          {role && <button type="button" className="btn small" onClick={role.run}>{role.name}</button>}
          <button type="button" className="btn small main" onClick={open}>{t('node.openFolder')}</button>
        </div>
      </Frame></div>
    </div>
  );
}
