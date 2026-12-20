import { useMemo, type MouseEvent as ReactMouse } from 'react';
import { api } from '../core/api';
import { tr, useT } from '../core/i18n';
import { spotNow, pinPaths } from '../core/node';
import { useSettings } from '../core/settings';
import { duplicate, fail, prompt, remove, useApp, type MenuItem } from '../core/store';
import { openCard, renameCard, sectionOf, sections, useWorld, viewOf, type Card } from '../core/world';
import { Icon } from '../ui/Icon';
import { Frame } from '../ui/kit';
import { Diamond, Face, fx, openFull, useColour } from './CardTip';
import { newCard, newSection } from './NewCard';
import { showMenu } from './Node';

const fold = (s: string) => s.toLowerCase().replaceAll('ё', 'е');

/** Действия с карточкой: одинаковые в каталоге мира и в дереве. */
export function cardMenu(card: Card): MenuItem[] {
  const t = tr();
  const at = spotNow();
  const rename = async () => { const name = await prompt({ title: t('tree.rename'), ok: t('common.save'), input: { label: t('card.name'), value: card.name } }); if (name) await renameCard(card.path, name); };
  return [
    { name: t('card.open'), run: () => openCard(card.path) },
    { name: t('card.expand'), run: () => openFull(card.path) },
    ...(at?.place ? [{ name: t('node.pinTo', { name: at.name }), line: true, run: () => void pinPaths(at, [card.path], 'cards') }] : []),
    { name: t('tree.rename'), line: true, run: () => void rename() },
    { name: t('tree.duplicate'), run: () => void duplicate(card.path) },
    { name: t('tree.reveal'), run: () => void api.reveal(card.path).catch(fail) },
    { name: t('tree.delete'), danger: true, line: true, run: () => void remove([card.path]) },
  ];
}

function Tile({ card }: { card: Card }) {
  const colour = useColour(card);
  const view = viewOf(card, useSettings((z) => z.s));
  const sub = card.data.aspect || card.data.tags[0] || sectionOf(card.path);
  return (
    <button type="button" className={`worldtile w-${view}`} style={fx(colour)} onClick={() => openCard(card.path, false)} onDoubleClick={() => openCard(card.path)} onContextMenu={(e) => showMenu(e, cardMenu(card))}>
      <Frame className="tilebox">
        {view === 'tooltip' ? <div className="mid"><Diamond size={104}><Face card={card} /></Diamond></div> : view === 'circle' ? <div className="mid"><div className="orb"><Face card={card} /></div></div> : <div className="pic"><Face card={card} scene={view === 'panorama'} tall={view === 'portrait'} /></div>}
        <div className="tilename"><b className="hd">{card.name}</b><small>{sub}</small></div>
      </Frame>
    </button>
  );
}

/** Все карточки мира по разделам. */
export function WorldCatalog() {
  const t = useT();
  const { all, section, query } = useWorld();
  const entries = useApp((s) => s.entries);
  const list = useMemo(() => sections(entries), [entries]);
  const now = list.includes(section) ? section : '';
  const words = fold(query).split(/\s+/).filter(Boolean);
  const shown = all.filter((c) => (!now || sectionOf(c.path) === now) && words.every((w) => fold(`${c.name} ${c.data.tags.join(' ')} ${c.data.aspect} ${c.data.facts.flat().join(' ')}`).includes(w)));
  const count = (s: string) => all.filter((c) => sectionOf(c.path) === s).length;
  const pick = (s: string) => useWorld.setState({ section: s });
  const over = useApp((s) => s.over === ':world');
  const menu = (e: ReactMouse) => showMenu(e, [{ name: t('card.new'), run: () => newCard({ section: now || 'Персонажи' }) }, { name: t('world.newSection'), run: () => void newSection().then((s) => s && pick(s)) }]);
  return (
    <div className={`page scroll plain ${over ? 'worldover' : ''}`} data-dir=":world" onContextMenu={(e) => { if (!(e.target as HTMLElement).closest('input')) menu(e); }}>
      <div className="catalog world">
        <header>
          <h1 className="hd">{t('world.title')}</h1>
          <div className="choice" role="group" aria-label={t('world.section')}>
            <button type="button" aria-pressed={!now} onClick={() => pick('')}>{t('world.all')}</button>
            {list.map((s) => <button key={s} type="button" aria-pressed={now === s} onClick={() => pick(s)}>{s}{count(s) > 0 && <small>{count(s)}</small>}</button>)}
          </div>
          <div className="findbox"><Icon name="search" size={16} color="var(--mu)" /><input type="search" value={query} placeholder={t('world.find')} aria-label={t('world.find')} spellCheck={false} onChange={(e) => useWorld.setState({ query: e.target.value })} /></div>
          <button type="button" className="btn main" onClick={() => newCard({ section: now || 'Персонажи' })}>{t('card.new')}</button>
        </header>
        {shown.length > 0 ? <div className="worldgrid">{shown.map((c) => <Tile key={c.path} card={c} />)}</div>
          : <div className="worldempty"><p className="lead mu">{t(words.length ? 'world.nothing' : now ? 'world.emptySection' : 'world.empty', { name: now })}</p>{!words.length && <p className="dropbox">{t('world.drop')}</p>}</div>}
      </div>
    </div>
  );
}
