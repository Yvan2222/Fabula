import { open as ask } from '@tauri-apps/plugin-dialog';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../core/api';
import { docs, type Doc } from '../core/docs';
import { useT, type Key } from '../core/i18n';
import { bringTo, spotOf, type Spot } from '../core/node';
import { CARD_TEXT, shelf } from '../core/pins';
import { useMentions } from '../core/links';
import { openScript } from '../core/schemes';
import { schemeName, seriesOf } from '../core/graph';
import { useSetting, useSettings, VIEWS, type ViewId } from '../core/settings';
import { fail, move, prompt, remove, reveal, useApp, type MenuItem } from '../core/store';
import { dirOf, extOf } from '../core/tree';
import { editCard, formsOf, HOME, openCard, openWorld, PARTS, patchCard, renameCard, scenesOf, sectionOf, sections, textOf, useWorld, viewOf, type Card, type CardData, type FormLook, type Part as CardPart } from '../core/world';
import { useSchemes } from '../core/schemes';
import { Icon } from '../ui/Icon';
import { Frame } from '../ui/kit';
import { closeFull, Diamond, Face, fx, pictureOf, useColour, useTip } from './CardTip';
import { Trouble } from './DocParts';
import { useSheet } from './Editor';
import { openLight, Thumb } from './Media';
import { ModelView } from './Model';
import { Boards, Grow, Refs, showMenu, Sounds, useSort } from './Node';
import { Plain } from './Plain';
import { Mentions } from './Inline';

const MODELS = ['obj', 'glb', 'gltf', 'fbx', 'bbmodel'];

/* Правка на месте */

function Name({ card, className }: { card: Card; className: string }) {
  const t = useT();
  const [value, setValue] = useState(card.name);
  useEffect(() => { setValue(card.name); }, [card.name]);
  const apply = async () => { if (!value.trim() || !(await renameCard(card.path, value))) setValue(card.name); };
  return <Grow className={`hd cardname ${className}`} value={value} label={t('card.name')} onChange={setValue} onEnter={() => (document.activeElement as HTMLElement).blur()} onBlur={() => void apply()} />;
}

/** Слова, которые уже есть в других карточках: подсказываем их, чтобы «Меч» и «меч» не расходились. */
const useWords = (of: (d: CardData) => string[]) => { const all = useWorld((s) => s.all); return useMemo(() => [...new Set(all.flatMap((c) => of(c.data)).filter(Boolean))].sort(), [all, of]); };
const tagsOf = (d: CardData) => d.tags, keysOf = (d: CardData) => d.facts.map((f) => f[0]);

function Tags({ card }: { card: Card }) {
  const t = useT();
  const [value, setValue] = useState('');
  const { tags } = card.data;
  const words = useWords(tagsOf);
  const set = (next: string[]) => patchCard(card.path, { tags: next });
  const add = (word = value) => { const x = word.trim(); setValue(''); if (x && !tags.includes(x)) set([...tags, x]); };
  return (
    <div className="tags">
      {tags.map((x) => <span key={x} className="hd">{x}<button type="button" aria-label={t('card.dropTag', { name: x })} onClick={() => set(tags.filter((y) => y !== x))}><Icon name="close" size={10} width={3} /></button></span>)}
      <input
        value={value} list="card-tags" placeholder={t('card.addTag')} aria-label={t('card.addTag')} maxLength={40} spellCheck={false} size={Math.max(8, value.length + 1)}
        onChange={(e) => (e.target.value.endsWith(',') ? add(e.target.value.slice(0, -1)) : setValue(e.target.value))}
        onBlur={() => add()} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } if (e.key === 'Backspace' && !value && tags.length) set(tags.slice(0, -1)); if (e.key === 'Escape') setValue(''); }}
      />
      <datalist id="card-tags">{words.filter((w) => !tags.includes(w)).map((w) => <option key={w} value={w} />)}</datalist>
    </div>
  );
}

/** Свойства: слева название, справа значение. `part` показывает половину списка, как по сторонам круга магии. */
function Facts({ card, part, tall }: { card: Card; part?: 0 | 1; tall?: boolean }) {
  const t = useT();
  const { facts } = card.data;
  const [blank, setBlank] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const words = useWords(keysOf);
  const half = Math.ceil(facts.length / 2);
  const from = part === 1 ? half : 0, to = part === 0 ? half : facts.length;
  const set = (next: [string, string][]) => patchCard(card.path, { facts: next });
  const put = (i: number, row: [string, string]) => {
    const empty = !row[0].trim() && !row[1].trim();
    if (i === facts.length) { if (!empty) { setBlank(false); set([...facts, row]); } return; }
    set(empty ? facts.filter((_, k) => k !== i) : facts.map((f, k) => (k === i ? row : f)));
  };
  const sort = useSort(facts.length, (a, b) => editCard(card.path, (d) => { const next = [...d.facts]; next.splice(b, 0, ...next.splice(a, 1)); return { ...d, facts: next }; }));
  const add = () => { setBlank(true); setTimeout(() => box.current?.querySelector<HTMLElement>('.fact:last-of-type input')?.focus()); };
  const rows = facts.slice(from, to).map((f, k) => ({ f, i: from + k }));
  const last = part === undefined || part === 1;
  return (
    <div ref={box} className={`facts ${tall ? 'tall' : ''}`} data-list="">
      {rows.map(({ f, i }) => <Fact key={`${i}:${f[0]}:${f[1]}`} row={f} put={(r) => put(i, r)} look={sort.look(i)} i={i} grab={(e) => sort.grab(e, i)} drop={() => set(facts.filter((_, k) => k !== i))} />)}
      {/* Ключ меняется с каждым новым свойством: пустая строка начинается заново, а не держит только что введённое. */}
      {last && blank && <Fact key={`new:${facts.length}`} row={['', '']} put={(r) => put(facts.length, r)} look="" i={facts.length} close={() => setBlank(false)} next={add} />}
      {last && !blank && <button type="button" className="addfact" onClick={add}><Icon name="plus" size={12} width={2.4} />{t('card.addFact')}</button>}
      <datalist id="card-keys">{words.map((w) => <option key={w} value={w} />)}</datalist>
    </div>
  );
}
function Fact({ row, put, look, i, grab, drop, close, next }: { row: [string, string]; put: (r: [string, string]) => void; look: string; i: number; grab?: (e: React.PointerEvent<HTMLElement>) => void; drop?: () => void; close?: () => void; next?: () => void }) {
  const t = useT();
  const [k, setK] = useState(row[0]);
  const [v, setV] = useState(row[1]);
  const box = useRef<HTMLDivElement>(null);
  const save = () => { if (k !== row[0] || v !== row[1]) put([k.trim(), v.trim()]); else if (!k && !v) close?.(); };
  return (
    <div ref={box} className={`fact ${look}`} data-i={i} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget)) save(); }}>
      {grab && <span className="grip" aria-hidden="true" onPointerDown={grab}><Icon name="grip" size={14} width={2.4} /></span>}
      <input value={k} list="card-keys" aria-label={t('card.factName')} placeholder={t('card.factName')} maxLength={80} spellCheck={false} onChange={(e) => setK(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); box.current!.querySelector('textarea')!.focus(); } }} />
      <Grow value={v} label={t('card.factValue')} placeholder={t('card.factValue')} onChange={setV} onEnter={() => { (document.activeElement as HTMLElement).blur(); next?.(); }} />
      {drop && <button type="button" className="unpin" aria-label={t('card.dropFact')} title={t('card.dropFact')} onClick={drop}><Icon name="close" size={12} width={2.6} /></button>}
    </div>
  );
}

/* Модель и облики */

/** Какой облик открыт, помним до закрытия программы: вид карточки меняют, а рыцарь остаётся берсерком. */
const chosen = new Map<string, string>();

function Figure({ card, at, height, quiet }: { card: Card; at: Spot; height: number; quiet?: boolean }) {
  const t = useT();
  const entries = useApp((s) => s.entries);
  const format = useSetting('modelFormat');
  const forms = useMemo(() => formsOf(card, entries, format), [card, entries, format]);
  const [key, setKey] = useState(chosen.get(card.path) ?? '');
  const now = forms.find((f) => f.key === key) ?? forms[0];
  const over = useApp((s) => s.pinOver?.node === at.path && s.pinOver.slot === null);
  // Только что принесённую модель сразу показываем.
  const count = useRef(forms.length);
  useEffect(() => { if (forms.length > count.current) choose(forms.at(-1)!.key); count.current = forms.length; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [forms]);
  const choose = (k: string) => { chosen.set(card.path, k); setKey(k); };
  const fromDisk = async () => {
    const got = await ask({ multiple: true, title: t('card.addModel'), filters: [{ name: t('card.model'), extensions: MODELS }] }).catch(() => null);
    const list = Array.isArray(got) ? got : got ? [got] : [];
    if (list.length) await bringTo(at, list, null);
  };
  /** Порядок и названия обликов человек задаёт сам: тогда они попадают в запись карточки. */
  const write = (change: (list: { path: string; name: string }[]) => { path: string; name: string }[]) => patchCard(card.path, { forms: change(forms.map((f) => ({ path: f.pin ?? f.path, name: f.pin && card.data.forms.find((x) => x.path === f.pin)?.name || '' }))) });
  const menu = (f: FormLook, i: number): MenuItem[] => [
    { name: t('tree.rename'), run: () => void prompt({ title: t('card.formName'), ok: t('common.save'), input: { label: t('graph.name'), value: f.name } }).then((name) => name && write((l) => l.map((x, k) => (k === i ? { ...x, name } : x)))) },
    ...(i ? [{ name: t('card.formFirst'), run: () => void write((l) => [l[i]!, ...l.filter((_, k) => k !== i)]) }] : []),
    ...(f.missing ? [] : [{ name: t('node.big'), line: true, run: () => openLight([{ path: f.path }], 0) }, { name: t('tabs.inTree'), run: () => { reveal(f.path); useSettings.getState().set({ treeOpen: true }); useApp.setState({ picked: [f.path] }); } }, { name: t('tree.reveal'), run: () => void api.reveal(f.path).catch(fail) }]),
    f.files.some((p) => p.startsWith(`${card.path}/`))
      ? { name: t('node.toTrash'), danger: true, line: true, run: () => { if (f.pin) patchCard(card.path, { forms: card.data.forms.filter((x) => x.path !== f.pin) }); void remove(dropOf(card, f)); } }
      : { name: t('node.unpin'), line: true, run: () => patchCard(card.path, { forms: card.data.forms.filter((x) => x.path !== f.pin) }) },
  ];
  const picture = pictureOf(card, entries);
  return (
    <div className={`figure ${over ? 'over' : ''}`}>
      <div className="glow" style={{ height }}>
        {now && !now.missing ? <ModelView key={now.path} path={now.path} /> : now ? <p className="mvnote"><Icon name="cube" size={34} width={1.3} /><span>{t('model.gone', { name: now.path })}</span></p>
          : picture ? <button type="button" className="still" onClick={() => openLight([{ path: picture }], 0)} aria-label={t('node.big')}><Thumb path={picture} /></button>
          : <div className="mvnote"><Face card={card} />{!quiet && <><span>{t(height < 300 ? 'card.emptyModelShort' : 'card.emptyModel')}</span><span className="acts"><button type="button" className="btn small" onClick={() => void fromDisk()}>{t('node.fromComputer')}</button></span></>}</div>}
      </div>
      {forms.length > 1 && <div className="forms" role="group" aria-label={t('card.forms')}>{forms.map((f, i) => <button key={f.key} type="button" aria-pressed={f === now} className={f.missing ? 'lost' : ''} onClick={() => choose(f.key)} onContextMenu={(e) => showMenu(e, menu(f, i))}>{f.name}</button>)}</div>}
      {now && !quiet && <button type="button" className="more" aria-label={t('card.forms')} title={t('card.forms')} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); showMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault() {}, stopPropagation() {} }, [...menu(now, forms.indexOf(now)), { name: t('card.addForm'), line: true, run: () => void fromDisk() }]); }}><Icon name="dots" size={16} width={2.4} /></button>}
      {!forms.length && picture && !quiet && <p className="dropbox">{t('card.emptyModel')}</p>}
    </div>
  );
}
/** Вместе с моделью уходит её папка с текстурами, если в ней больше ничего чужого нет. */
function dropOf(card: Card, f: FormLook): string[] {
  const dirs = new Set(f.files.map(dirOf));
  const home = `${card.path}/Модели/`;
  return [...dirs].flatMap((d) => (d.startsWith(home) && !d.slice(home.length).includes('/') ? [d] : f.files.filter((p) => dirOf(p) === d)));
}

/* Разделы */

function Scenes({ card }: { card: Card }) {
  const t = useT();
  useSchemes((s) => s.all);
  const list = scenesOf(card.path);
  const many = new Set(list.map((x) => x.place.scheme)).size > 1;
  const told = useMentions(card.path, `${card.path}/${CARD_TEXT}`).length > 0;
  return (
    <section className="part" aria-label={t('card.used')}>
      <header><h2 className="hd">{t('card.used')}</h2></header>
      {list.length > 0 && <div className="scenes">{list.map(({ place, path }) => <button key={path} type="button" className="chip" title={`${seriesOf(place.scheme)}, ${schemeName(place.scheme)}`} onClick={() => { closeFull(); openScript(path); }}>{place.num}. {place.name}{many && <small>{seriesOf(place.scheme)}, {schemeName(place.scheme)}</small>}</button>)}</div>}
      <Mentions path={card.path} own={`${card.path}/${CARD_TEXT}`} />
      {!list.length && !told && <p className="partnote">{t('card.unused')}</p>}
    </section>
  );
}

interface Body { card: Card; at: Spot; text: ReactNode; quiet?: boolean }
/** Карточка в выбранном виде. `quiet` прячет пустые разделы: так она выглядит поверх сценария. */
function CardBody({ card, at, text, quiet }: Body) {
  const t = useT();
  const entries = useApp((s) => s.entries), tree = useApp((s) => s.tree);
  const things = useMemo(() => shelf({ path: card.path, pins: card.data.pins }, entries, tree, () => false, new Set(card.skins)), [card, entries, tree]);
  const colour = useColour(card);
  const view = viewOf(card, useSettings((z) => z.s));
  const show = (p: CardPart) => !card.data.hide.includes(p);
  const rest = (parts: CardPart[]) => {
    const made: Partial<Record<CardPart, ReactNode>> = {
      sounds: (!quiet || things.sounds.length > 0) && <Sounds key="sounds" at={at} items={things.sounds} />,
      video: (!quiet || things.boards.length > 0) && <Boards key="video" at={at} items={things.boards} />,
      refs: (!quiet || things.refs.length > 0) && <Refs key="refs" at={at} items={things.refs} fit={150} />,
      used: <Scenes key="used" card={card} />,
    };
    const list = parts.filter(show).map((p) => made[p]).filter(Boolean);
    return list.length ? <div className="sects">{list}</div> : null;
  };
  const line = <div className="dv" />;
  const words = show('text') && <div className="cardtext">{text}</div>;
  const facts = (props: { part?: 0 | 1; tall?: boolean }) => show('facts') && <Facts card={card} {...props} />;
  const figure = (height: number) => show('model') && <Figure card={card} at={at} height={height} quiet={quiet} />;

  const wide = things.refs.find((r) => !r.missing);
  return (
    <div className={`card v-${view}`} style={fx(colour)}>
      {view === 'portrait' && (
        <div className="op"><Frame className="cardbox">
          {figure(460)}
          <div className="cardmain"><div className="cardhead"><Name card={card} className="xl" /><Tags card={card} /></div>{line}{words}{facts({})}{line}{rest(['sounds', 'used', 'video', 'refs'])}</div>
        </Frame></div>
      )}
      {view === 'tooltip' && (
        <div className="op duo">
          <Frame className="cardbox">
            <div className="cardhead faced"><Diamond size={84}><Face card={card} /></Diamond><div><Name card={card} className="md" /><Tags card={card} /></div></div>
            {show('facts') && <>{line}<h2 className="hd">{t('card.facts')}</h2>{facts({})}</>}
            {show('text') && <>{line}<h2 className="hd">{t('card.text')}</h2>{words}</>}
            {(show('sounds') || show('used')) && line}{rest(['sounds', 'used'])}
          </Frame>
          <div className="beside">{figure(330)}{rest(['video', 'refs'])}</div>
        </div>
      )}
      {view === 'circle' && (
        <div className="op"><Frame className="cardbox">
          <div className="spell">{facts({ part: 0, tall: true }) || <span />}<div className="ringbox"><Ring />{figure(250)}</div>{facts({ part: 1, tall: true }) || <span />}</div>
          <div className="cardhead mid"><Name card={card} className="lg" /><Tags card={card} /></div>{words}{line}{rest(['sounds', 'used', 'video', 'refs'])}
        </Frame></div>
      )}
      {view === 'panorama' && (
        <div className="op"><Frame className="cardbox">
          <div className={`wide ${wide ? '' : 'none'}`} data-slot="refs">
            {wide ? <button type="button" aria-label={t('node.big')} onClick={() => openLight([{ path: wide.path }], 0)}><Thumb path={wide.path} /></button> : <p>{t('card.emptyWide')}</p>}
            <div className="cardhead"><Name card={card} className="xl" /><Tags card={card} /></div>
          </div>
          <div className="below"><div className="cardmain">{words}{facts({})}{rest(['sounds', 'used'])}</div><div className="cardside">{figure(320)}{rest(['video', 'refs'])}</div></div>
        </Frame></div>
      )}
    </div>
  );
}

/** Круг рун: у звезды девять лучей, по числу аспектов. */
const STAR = Array.from({ length: 10 }, (_, i) => { const a = ((i * 4) / 9) * Math.PI * 2; return `${i ? 'L' : 'M'}${(170 + Math.sin(a) * 126).toFixed(1)} ${(170 - Math.cos(a) * 126).toFixed(1)}`; }).join('');
const SIGNS = [[0, -8, 0, 8, 5, -3, 0, -8], [-4, -8, 4, 8, -4, 8], [-4, 8, -4, -8, 4, 0, -4, 3], [0, -8, 0, 8, -5, 2, 5, -2], [-4, -8, -4, 8, 4, -8, 4, 8], [0, 8, 0, -2, -5, -8, 0, -2, 5, -8]];
const RUNES = Array.from({ length: 18 }, (_, i) => {
  const a = (i / 18) * Math.PI * 2, p = SIGNS[i % 6]!;
  return p.map((x, k) => (k % 2 ? '' : `${k ? 'L' : 'M'}${(170 + Math.sin(a) * (149 - p[k + 1]!) + Math.cos(a) * x).toFixed(1)} ${(170 - Math.cos(a) * (149 - p[k + 1]!) + Math.sin(a) * x).toFixed(1)}`)).join('');
}).join('');
const Ring = () => (
  <svg viewBox="0 0 340 340" aria-hidden="true" fill="none" stroke="var(--fx)">
    <circle cx="170" cy="170" r="164" strokeWidth="2" /><circle cx="170" cy="170" r="134" strokeWidth="2" /><circle cx="170" cy="170" r="126" opacity=".5" /><path d={STAR} opacity=".45" />
    <g className="ring"><path d={RUNES} strokeWidth="2.4" strokeLinecap="square" /></g>
  </svg>
);

/* Настройки карточки */

const SKETCH: Record<ViewId, string> = {
  portrait: 'M4 3h14v26H4zM23 6h20M23 11h14M23 17h20M23 21h20M23 25h12',
  tooltip: 'M5 3h24v26H5zM11 6l4 4-4 4-4-4zM18 8h8M18 12h5M9 18h16M9 22h16M33 8h11v16H33z',
  circle: 'M24 3a10 10 0 1 0 .01 0zM24 7a6 6 0 1 0 .01 0zM4 10h6M4 15h6M38 10h6M38 15h6M15 27h18',
  panorama: 'M4 3h40v13H4zM4 13l10-6 8 6 7-4 15 5M4 21h22M4 25h18M30 20h14v9H30z',
};

function Aside({ card }: { card: Card }) {
  const t = useT();
  const s = useSettings((z) => z.s);
  const entries = useApp((z) => z.entries);
  const view = viewOf(card, s);
  const { aspect, color, hide, format } = card.data;
  const patch = (p: Partial<CardData>, tag?: string) => patchCard(card.path, p, tag);
  const forms = formsOf(card, entries, s.modelFormat);
  const has = new Set(forms.flatMap((f) => f.files.map((p) => (extOf(p) === 'gltf' ? 'glb' : extOf(p)))));
  return (
    <aside className="cardset" aria-label={t('card.settings')}>
      <div><h2 className="hd">{t('card.view')}</h2><div className="views">{VIEWS.map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => patch({ view: v })}><svg viewBox="0 0 48 32" aria-hidden="true"><path d={SKETCH[v]} /></svg>{t(`opt.view.${v}` as Key)}</button>)}</div></div>
      <div><h2 className="hd">{t('card.colour')}</h2>
        <div className="aspects">
          {s.aspects.map((a) => <button key={a.name} type="button" aria-pressed={!color && aspect === a.name} aria-label={a.name} title={a.name} style={{ background: a.color }} onClick={() => patch({ aspect: aspect === a.name && !color ? '' : a.name, color: '' })} />)}
          <label className={`own ${color ? 'on' : ''}`} title={t('card.ownColour')} style={color ? { background: color } : undefined}><input type="color" aria-label={t('card.ownColour')} value={color || '#b79cff'} onChange={(e) => patch({ color: e.target.value }, 'color')} />{!color && <Icon name="plus" size={14} width={2.2} />}</label>
        </div>
        <p className="mu">{[aspect, color && t('card.ownColour').toLowerCase()].filter(Boolean).join(', ') || t('card.noAspect')}</p>
      </div>
      <div><h2 className="hd">{t('card.model')}</h2>
        <label className="field">{t('card.format')}
          <select value={format} onChange={(e) => patch({ format: e.target.value })}>
            <option value="">{t('card.formatUsual', { name: t(`opt.modelFormat.${s.modelFormat}` as Key) })}</option>
            {(['obj', 'glb', 'fbx', 'bbmodel'] as const).map((f) => <option key={f} value={f}>{t(`opt.modelFormat.${f}` as Key)}{forms.length > 0 && !has.has(f) ? ` (${t('card.noFile')})` : ''}</option>)}
          </select>
        </label>
      </div>
      <div><h2 className="hd">{t('card.show')}</h2>{PARTS.map((p) => <label key={p} className="check"><input type="checkbox" checked={!hide.includes(p)} onChange={(e) => patch({ hide: e.target.checked ? hide.filter((x) => x !== p) : [...hide, p] })} />{t(`card.part.${p}` as Key)}</label>)}</div>
      <div><h2 className="hd">{t('world.section')}</h2><label className="field"><select aria-label={t('world.section')} value={sectionOf(card.path)} onChange={(e) => void toSection(card, e.target.value)}>{sections(entries).map((x) => <option key={x}>{x}</option>)}</select></label></div>
    </aside>
  );
}
async function toSection(card: Card, section: string) {
  const dir = `${HOME}/${section}`;
  if (!useApp.getState().entries.some((e) => e.path === dir)) await api.make(HOME, section, true).catch(fail);
  await move([card.path], dir);
}

/* Страницы */

/** Описание в редакторе. Прокручивается вся карточка, а не текст внутри неё. */
function Sheet({ doc }: { doc: Doc }) {
  const sheet = useSheet(doc, false);
  return <div ref={sheet.scroll} className={sheet.className} style={{ fontSize: sheet.style.fontSize }}><div ref={sheet.host} /></div>;
}

export function CardPage({ doc, card }: { doc: Doc; card: Card }) {
  const t = useT();
  const side = useSetting('cardSide');
  const view = viewOf(card, useSettings((z) => z.s));
  const at = useMemo<Spot>(() => ({ path: card.path, name: card.name }), [card.path, card.name]);
  return (
    <div className="page cardpage" data-pin={card.path}>
      <Trouble doc={doc} />
      <header className="cardtop">
        <button type="button" className="btn small" onClick={() => openWorld(sectionOf(card.path))}><Icon name="back" size={13} />{sectionOf(card.path)}</button>
        <i />
        <button type="button" className="btn small toggle" aria-pressed={side} onClick={() => useSettings.getState().set({ cardSide: !side })}><Icon name="side" size={15} />{t('card.settings')}</button>
      </header>
      <div className="cardgrid">
        <div className="cardscroll"><CardBody key={`${card.path}${view}`} card={card} at={at} text={<Sheet key={doc.path} doc={doc} />} /></div>
        {side && <Aside card={card} />}
      </div>
    </div>
  );
}

/** Карточка поверх сценария: посмотреть и вернуться, не теряя места. */
export function CardFullLayer() {
  const path = useTip((s) => s.full);
  const card = useWorld((s) => s.all.find((c) => c.path === path));
  return card ? <Full key={card.path} card={card} /> : null;
}
function Full({ card }: { card: Card }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const at = spotOf(card.path)!;
  const [text, setText] = useState('');
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current!.focus();
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const live = docs.get(textOf(card))?.state.doc.toString();
    if (live !== undefined) return setText(live);
    let here = true;
    api.read(textOf(card)).then((d) => here && setText(d.text), () => {});
    return () => { here = false; };
  }, [card]);
  return (
    <div
      ref={box} className="cardfull" role="dialog" aria-modal="true" aria-label={card.name} tabIndex={-1} data-pin={card.path} onPointerDown={(e) => e.target === e.currentTarget && closeFull()}
      onKeyDown={(e) => { if (e.key === 'Escape' && !useApp.getState().menu && !document.querySelector('.light')) { e.stopPropagation(); closeFull(); } }}
    >
      <div className="fullbar"><button type="button" className="btn" onClick={() => { closeFull(); openCard(card.path); }}>{t('card.open')}</button><button type="button" className="btn main" onClick={closeFull}>{t('common.close')}</button></div>
      <CardBody card={card} at={at} quiet text={<Plain text={text} />} />
    </div>
  );
}
