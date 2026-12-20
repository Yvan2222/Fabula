import { useMemo, useState } from 'react';
import { useT } from '../core/i18n';
import { pinOf, useLines, type Line } from '../core/lines';
import { pinLines, pinPaths, pinsAt, usePicker, type Picker } from '../core/node';
import { accepts, framesIn, soundKind, type Slot } from '../core/pins';
import { playSound, usePlayer } from '../core/player';
import { useSchemes } from '../core/schemes';
import { useApp } from '../core/store';
import { catalogOf, dirOf, nameOf, stemOf } from '../core/tree';
import { colourOf, findCard, useWorld } from '../core/world';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/kit';
import { Face, fx } from './CardTip';
import { Thumb, useUrl } from './Media';

/** Выбор материалов, которые уже лежат в проекте. */
export function PinPickerLayer() {
  const now = usePicker((s) => s.now);
  return now && <Box key={now.slot} picker={now} />;
}

const LIMIT = { refs: 60, boards: 60, sounds: 80, lines: 80, cards: 60 };
const FIRST = { refs: 'ref', boards: 'brd', sounds: 'aud', lines: 'say', cards: 'world' } as const;
const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');
const lineKey = (l: Line) => `${l.file}\n${l.row}`;

function Box({ picker }: { picker: Picker }) {
  const t = useT();
  const { at, slot } = picker;
  const [query, setQuery] = useState(picker.query);
  const [chosen, setChosen] = useState<string[]>([]);
  const { entries, tree } = useApp();
  const lines = useLines((s) => s.list);
  useSchemes((s) => s.all);
  const cards = useWorld((s) => s.all);
  const pins = pinsAt(at);
  const close = () => usePicker.setState({ now: null });
  const words = fold(query).split(/\s+/).filter(Boolean);
  const fits = (s: string) => { const f = fold(s); return words.every((w) => f.includes(w)); };

  const files = useMemo(() => {
    if (slot === 'lines' || slot === 'cards') return [];
    const have = new Set(slot === 'boards' ? pins?.boards.map((b) => b.path) : pins?.[slot]);
    const ok = entries.filter((e) => !have.has(e.path) && accepts(slot, e.path, e.dir ? (tree.get(e.path) ?? []).filter((x) => !x.dir).map((x) => x.path) : undefined) && !(e.dir && slot === 'sounds'));
    // Сначала свой каталог, в нём свежие файлы выше: закрепляют чаще всего то, что положили только что.
    return ok.sort((a, b) => Number(catalogOf(b.path) === FIRST[slot]) - Number(catalogOf(a.path) === FIRST[slot]) || b.time - a.time).map((e) => e.path);
  }, [entries, tree, slot, pins]);
  // Отдельные кадры раскадровок только мешают выбирать, поэтому видны лишь в поиске. Папка с ними есть в списке целиком.
  const isFrame = (p: string) => catalogOf(p) === 'brd' && dirOf(p).includes('/') && framesIn(dirOf(p), tree).length > 2;
  const found = files.filter((p) => fits(p) && (words.length > 0 || !isFrame(p)));
  const said = slot === 'lines' ? lines.filter((l) => !(l.id && pins?.lines.includes(pinOf(l.file, l.id))) && fits(`${l.who} ${l.text} ${stemOf(l.file)}`)) : [];
  const people = slot === 'cards' ? cards.filter((c) => !pins?.cards.some((p) => findCard(p, cards) === c) && fits(`${c.name} ${c.path} ${c.data.tags.join(' ')} ${c.data.aspect}`)) : [];
  const total = slot === 'lines' ? said.length : slot === 'cards' ? people.length : found.length;
  const limit = LIMIT[slot];

  const toggle = (key: string) => setChosen((c) => (c.includes(key) ? c.filter((x) => x !== key) : [...c, key]));
  const done = (keys: string[]) => {
    close();
    if (slot === 'lines') void pinLines(at, keys.map((k) => lines.find((l) => lineKey(l) === k)).filter((l) => l !== undefined));
    else void pinPaths(at, keys, slot);
  };
  const props = (key: string) => ({ type: 'button' as const, 'aria-pressed': chosen.includes(key), onClick: () => toggle(key), onDoubleClick: () => done([...new Set([...chosen, key])]) });

  return (
    <Modal title={t(`pick.${slot as Slot}`)} close={close} wide>
      <form onSubmit={(e) => { e.preventDefault(); if (chosen.length) done(chosen); else if (total === 1) done([slot === 'lines' ? lineKey(said[0]!) : slot === 'cards' ? people[0]!.path : found[0]!]); }}>
        <div className="findbox"><Icon name="search" size={18} color="var(--mu)" /><input data-first value={query} placeholder={t('pick.find')} aria-label={t('pick.find')} spellCheck={false} onChange={(e) => setQuery(e.target.value)} /></div>
        <div className={`picks ${slot === 'refs' || slot === 'boards' || slot === 'cards' ? 'pics' : ''}`}>
          {slot === 'lines' && said.slice(0, limit).map((l) => <button key={lineKey(l)} {...props(lineKey(l))} className="pickrow"><b>{l.who}</b><span>{l.text}</span></button>)}
          {slot === 'sounds' && found.slice(0, limit).map((p) => <SoundPick key={p} path={p} props={props(p)} />)}
          {(slot === 'refs' || slot === 'boards') && found.slice(0, limit).map((p) => <button key={p} {...props(p)} className="pickpic" title={p}><Thumb path={p} alt="" /><span>{stemOf(p)}</span></button>)}
          {people.slice(0, limit).map((c) => <button key={c.path} {...props(c.path)} className="pickpic" style={fx(colourOf(c))} title={c.path}><Face card={c} /><span>{c.name}</span></button>)}
          {!total && <p className="partnote">{t(words.length ? 'pick.none' : slot === 'cards' ? 'pick.noCards' : 'pick.empty')}</p>}
          {total > limit && <p className="partnote">{t('pick.more', { n: total - limit })}</p>}
        </div>
        <div className="acts"><button type="button" className="btn" onClick={close}>{t('common.cancel')}</button><button type="submit" className="btn main" disabled={!chosen.length}>{chosen.length ? t('pick.okN', { n: chosen.length }) : t('pick.ok')}</button></div>
      </form>
    </Modal>
  );
}

function SoundPick({ path, props }: { path: string; props: { type: 'button'; 'aria-pressed': boolean; onClick: () => void; onDoubleClick: () => void } }) {
  const t = useT();
  const url = useUrl(path);
  const playing = usePlayer((s) => s.path === path && s.playing);
  return (
    <div className="picksound">
      <button type="button" className="play" aria-label={t(playing ? 'node.pause' : 'node.play')} onClick={() => playSound(path, url)}><Icon name={playing ? 'pause' : 'play'} size={14} width={playing ? 3 : 2} /></button>
      <button {...props} className="pickrow" title={path}><span>{stemOf(path)}</span><small>{soundKind(path) || nameOf(dirOf(path))}</small></button>
    </div>
  );
}
