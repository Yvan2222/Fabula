import { getVersion } from '@tauri-apps/api/app';
import { open } from '@tauri-apps/plugin-dialog';
import { setVolume } from '../core/player';
import { useEffect, useRef, useState } from 'react';
import { api } from '../core/api';
import { KEYS, template, tr, useLang, useT, type Key } from '../core/i18n';
import { ACTIONS, allowed, clashes, comboOf, isMouse, mouseComboOf, type Action } from '../core/keys';
import { COLOURS, contrast, derive, PALETTES, type Palette, type PaletteId } from '../core/look';
import { CHOICES, paletteOf, RANGES, useSettings, useThemes, VIEWS, type Aspect, type Section, type Settings as All } from '../core/settings';
import { fail, prompt, toast, useApp } from '../core/store';
import { checkUpdate, installUpdate, useUpdate, type Phase } from '../core/update';
import { patchCard, useWorld } from '../core/world';
import { Choice, Frame, Range, Row, Switch } from '../ui/kit';
import { Icon } from '../ui/Icon';
import { CopiesPart, TrashPart } from './History';

const GROUPS: [Key, Section[]][] = [['set.group.app', ['look', 'anim', 'lang', 'keys']], ['set.group.work', ['doc', 'graph', 'cards', 'models', 'sound']], ['set.group.project', ['files', 'backup']]];
/** Слова, по которым раздел находится в поиске: названия всех его строк. */
const WORDS: Record<Section, Key[]> = {
  look: ['look.colour', 'look.own', 'look.frames', 'look.font', 'look.corner', 'look.dense', 'look.scale'],
  anim: ['anim.on', 'anim.open', 'anim.speed', 'anim.amb', 'anim.flow', 'anim.sys'],
  lang: ['lang.fallback', 'lang.file'],
  keys: ACTIONS.map((a) => `action.${a}` as Key),
  doc: ['doc.size', 'doc.width', 'doc.font', 'doc.frames', 'doc.spell', 'doc.marks'],
  graph: ['graphset.grid', 'graphset.snap', 'graphset.lines', 'graphset.carry', 'graphset.dbl', 'graphset.counts', 'graphset.peek', 'graphset.peekDelay', 'graphset.peekPlay'],
  cards: ['cardset.views', 'cardset.char', 'cardset.item', 'cardset.magic', 'cardset.place', 'cardset.other', 'cardset.tip', 'cardset.aspects'],
  models: ['modelset.format', 'modelset.mats', 'modelset.pixels', 'modelset.light', 'modelset.up', 'modelset.spin', 'modelset.play', 'modelset.obj', 'modelset.bbmodel'],
  sound: ['sound.volume', 'sound.peek'],
  files: ['files.reopen', 'files.drop', 'files.watch', 'files.hidden'],
  backup: ['backup.save', 'backup.copies', 'backup.trash', 'copies.title', 'trash.title'],
};

type Patch = (p: Partial<All>) => void;
const opts = <K extends keyof typeof CHOICES>(k: K) => {
  const t = tr();
  return CHOICES[k].map((v) => [v, t(`opt.${k}.${v}` as Key)] as const) as readonly (readonly [(typeof CHOICES)[K][number], string])[];
};

export function SettingsScreen({ section }: { section: Section }) {
  const t = useT();
  const { s, set, reset } = useSettings();
  const [query, setQuery] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const go = (x: Section | null) => useApp.setState({ section: x });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    return () => before?.focus?.();
  }, []);
  const q = query.trim().toLowerCase();
  const fits = (x: Section) => !q || [`set.${x}` as Key, ...WORDS[x]].some((k) => t(k).toLowerCase().includes(q));

  return (
    <div ref={box} className="settings op" role="dialog" aria-modal="true" aria-label={t('set.title')} tabIndex={-1} onKeyDown={(e) => { if (e.key === 'Escape' && !useApp.getState().ask) go(null); }}>
      <nav aria-label={t('set.sections')}>
        <input type="search" placeholder={t('set.find')} aria-label={t('set.find')} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { const first = GROUPS.flatMap((g) => g[1]).find(fits); if (e.key === 'Enter' && first) go(first); }} />
        {GROUPS.map(([name, list]) => list.some(fits) && (
          <div key={name}><h3>{t(name)}</h3>{list.filter(fits).map((x) => <button key={x} type="button" aria-current={x === section} onClick={() => go(x)}>{t(`set.${x}` as Key)}</button>)}</div>
        ))}
        {!GROUPS.some((g) => g[1].some(fits)) && <p className="mu">{t('find.nothing')}</p>}
      </nav>
      <div className="setbody"><div>
        <header>
          <h1 className="hd">{t(`set.${section}` as Key)}</h1>
          <button type="button" className="btn" onClick={() => reset(section)}>{t('set.reset')}</button>
          <button type="button" className="btn main" onClick={() => go(null)}>{t('set.close')}</button>
        </header>
        {section === 'look' && <Look s={s} set={set} />}
        {section === 'anim' && <Anim s={s} set={set} />}
        {section === 'lang' && <Languages s={s} set={set} />}
        {section === 'keys' && <KeyList s={s} set={set} />}
        {section === 'doc' && <section>
          <Range name={t('doc.size')} value={s.docSize} range={RANGES.docSize} unit=" px" set={(docSize) => set({ docSize })} />
          <Range name={t('doc.width')} value={s.docWidth} range={RANGES.docWidth} unit=" px" set={(docWidth) => set({ docWidth })} />
          <Choice name={t('doc.font')} value={s.docFont} list={opts('docFont')} set={(docFont) => set({ docFont })} />
          <Choice name={t('doc.frames')} hint={t('doc.framesHint')} value={s.frameView} list={opts('frameView')} set={(frameView) => set({ frameView })} />
          <Switch name={t('doc.framesSide')} hint={t('doc.framesSideHint')} on={s.framesSide} set={(framesSide) => set({ framesSide })} />
          <Switch name={t('doc.framesBig')} hint={t('doc.framesBigHint')} on={s.framesBig} set={(framesBig) => set({ framesBig })} />
          <Switch name={t('doc.spell')} hint={t('doc.spellHint')} on={s.spell} set={(spell) => set({ spell })} />
          <Switch name={t('doc.marks')} hint={t('doc.marksHint')} on={s.marks} set={(marks) => set({ marks })} />
        </section>}
        {section === 'graph' && <section>
          <Choice name={t('graphset.lines')} value={s.lines} list={opts('lines')} set={(lines) => set({ lines })} />
          <Switch name={t('graphset.grid')} on={s.grid} set={(grid) => set({ grid })} />
          <Switch name={t('graphset.snap')} hint={t('graphset.snapHint')} on={s.snap} set={(snap) => set({ snap })} />
          <Switch name={t('graphset.carry')} hint={t('graphset.carryHint')} on={s.carry} set={(carry) => set({ carry })} />
          <Choice name={t('graphset.dbl')} value={s.dbl} list={opts('dbl')} set={(dbl) => set({ dbl })} />
          <Switch name={t('graphset.counts')} hint={t('graphset.countsHint')} on={s.counts} set={(counts) => set({ counts })} />
          <Choice name={t('graphset.peek')} hint={t('graphset.peekHint')} value={s.peek} list={opts('peek')} set={(peek) => set({ peek })} />
          {s.peek === 'hover' && <Range name={t('graphset.peekDelay')} value={s.peekDelay} range={RANGES.peekDelay} unit={` ${t('unit.ms')}`} set={(peekDelay) => set({ peekDelay })} />}
          {s.peek !== 'off' && <Switch name={t('graphset.peekPlay')} on={s.peekPlay} set={(peekPlay) => set({ peekPlay })} />}
        </section>}
        {section === 'cards' && <Cards s={s} set={set} />}
        {section === 'models' && <Models s={s} set={set} />}
        {section === 'sound' && <section>
          <Range name={t('sound.volume')} value={s.volume} range={RANGES.volume} unit=" %" set={(volume) => { set({ volume }); setVolume(volume); }} />
          <Switch name={t('sound.peek')} hint={t('sound.peekHint')} on={s.peekSound} set={(peekSound) => set({ peekSound })} />
        </section>}
        {section === 'files' && <section>
          <Switch name={t('files.reopen')} on={s.reopen} set={(reopen) => set({ reopen })} />
          <Choice name={t('files.drop')} value={s.drop} list={opts('drop')} set={(drop) => set({ drop })} />
          <Switch name={t('files.watch')} hint={t('files.watchHint')} on={s.watch} set={(watch) => set({ watch })} />
          <Switch name={t('files.hidden')} hint={t('files.hiddenHint')} on={s.hidden} set={(hidden) => set({ hidden })} />
        </section>}
        {section === 'files' && <Updates on={s.updates} set={(updates) => set({ updates })} />}
        {section === 'backup' && <>
          <section>
            <Choice name={t('backup.save')} value={s.save} list={opts('save')} set={(save) => set({ save })} />
            <Range name={t('backup.copies')} hint={t('backup.copiesHint')} value={s.copies} range={RANGES.copies} unit="" set={(copies) => set({ copies })} />
            <Range name={t('backup.trash')} value={s.trash} range={RANGES.trash} unit={` ${t('unit.days')}`} set={(trash) => set({ trash })} />
          </section>
          <CopiesPart />
          <TrashPart />
        </>}
      </div></div>
    </div>
  );
}

function Swatch({ name, pal, on, go }: { name: string; pal: Palette; on: boolean; go: () => void }) {
  const d = derive(pal);
  return (
    <button type="button" className="swatch" aria-pressed={on} onClick={go} style={{ background: d.bg, color: d.tx }}>
      <svg viewBox="0 0 150 74" aria-hidden="true" preserveAspectRatio="xMinYMin slice">
        <path d="M0 0h12v74H0z" fill={d.rail} /><path d="M12 0h30v74H12z" fill={d.side} /><path d="M17 12h20M17 22h15M17 32h18" stroke={d.bd} strokeWidth="4" />
        <path d="M92 25h14M73 37v12" stroke={d.acc} strokeWidth="3" /><path d="M55 13h36v23H55zM107 13h32v23h-32z" fill={d.deep} stroke={d.acc} strokeWidth="2" /><path d="M58 50h30v13H58z" fill={d.tab} />
      </svg>
      <span style={{ background: d.rail }}>{name}</span>
    </button>
  );
}

function Look({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  const { list: files, load } = useThemes();
  useEffect(() => void load(), [load]);
  const pal = paletteOf(s, files);
  const c = contrast(pal.text, pal.bg);
  const mine = files.find((f) => f.id === s.pal);
  // Файл темы могли удалить: тогда программа показывает фиолетовую, её и отмечаем.
  const now = mine || (s.pal === 'own' && s.own) || s.pal in PALETTES ? s.pal : 'violet';
  const save = async () => {
    const name = await prompt({ title: t('look.save'), ok: t('common.save'), input: { label: t('look.saveName'), value: t('look.saveExample') } });
    if (!name) return;
    try {
      const file = await api.dataAdd('themes', name, JSON.stringify({ name, ...pal }, null, 2));
      await load();
      set({ pal: `file:${file}`, own: null });
    } catch (e) { fail(e); }
  };
  const fromFile = async () => {
    try {
      const path = await open({ filters: [{ name: 'JSON', extensions: ['json'] }], title: t('look.load') });
      if (!path) return;
      const file = await api.dataAddFile('themes', path);
      await load();
      if (useThemes.getState().list.some((f) => f.id === `file:${file}`)) set({ pal: `file:${file}` });
      else { await api.dataRemove('themes', file); toast(t('look.notTheme'), { bad: true }); }
    } catch (e) { fail(e); }
  };
  const drop = async () => {
    if (!mine) return;
    try {
      await api.dataRemove('themes', mine.file);
      set({ pal: 'violet' });
      await load();
      toast(t('look.removed', { name: mine.name }), { action: { name: t('common.undo'), run: () => void api.dataAdd('themes', mine.file, JSON.stringify({ name: mine.name, ...mine.pal }, null, 2)).then(load).then(() => set({ pal: mine.id })).catch(fail) } });
    } catch (e) { fail(e); }
  };
  return (
    <>
      <section>
        <h2 className="hd">{t('look.colour')}</h2>
        <div className="grid pals">
          {(Object.keys(PALETTES) as PaletteId[]).map((id) => <Swatch key={id} name={t(`pal.${id}`)} pal={PALETTES[id]} on={now === id} go={() => set({ pal: id })} />)}
          {files.map((f) => <Swatch key={f.id} name={f.name} pal={f.pal} on={s.pal === f.id} go={() => set({ pal: f.id })} />)}
          {s.own && <Swatch name={t('look.unsaved')} pal={s.own} on={s.pal === 'own'} go={() => set({ pal: 'own' })} />}
        </div>
      </section>
      <section>
        <div className="sechead"><h2 className="hd">{t('look.own')}</h2><span className={c < 4.5 ? 'bad' : 'mu'}>{t(c >= 7 ? 'look.great' : c >= 4.5 ? 'look.fine' : 'look.poor', { n: c.toLocaleString(t.code, { maximumFractionDigits: 1 }) })}</span></div>
        <div className="grid inks">
          {COLOURS.map((k) => (
            <label key={k} className="ink"><input type="color" value={pal[k]} onChange={(e) => set({ pal: 'own', own: { ...pal, [k]: e.target.value } })} /><span>{t(`ink.${k}`)}</span><small>{pal[k].toUpperCase()}</small></label>
          ))}
        </div>
        <div className="acts left">
          {s.pal === 'own' && <button type="button" className="btn main" onClick={() => void save()}>{t('look.save')}</button>}
          {mine && <button type="button" className="btn" onClick={() => void drop()}>{t('look.remove')}</button>}
          <button type="button" className="btn" onClick={() => void fromFile()}>{t('look.load')}</button>
          <button type="button" className="btn" onClick={() => void api.dataReveal('themes').catch(fail)}>{t('look.folder')}</button>
        </div>
      </section>
      <section>
        <h2 className="hd">{t('look.frames')}</h2>
        <div className="grid styles">
          {CHOICES.style.map((id) => (
            <button key={id} type="button" className="sample" aria-pressed={s.style === id} onClick={() => set({ style: id })}>
              <div data-sample={id}><div className="fq"><div className="hq">{t(`style.${id}`)}</div><div className="dq" /><small>{t(`style.${id}.about`)}</small></div></div>
            </button>
          ))}
        </div>
      </section>
      <section>
        <h2 className="hd">{t('look.more')}</h2>
        <Choice name={t('look.font')} hint={t('look.fontHint')} value={s.font} list={opts('font')} set={(font) => set({ font })} />
        <Choice name={t('look.corner')} value={s.corner} list={opts('corner')} set={(corner) => set({ corner })} />
        <Choice name={t('look.dense')} value={s.dense} list={opts('dense')} set={(dense) => set({ dense })} />
        <Range name={t('look.scale')} value={s.scale} range={RANGES.scale} unit=" %" set={(scale) => set({ scale })} />
      </section>
    </>
  );
}

function Anim({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  const [run, setRun] = useState(0);
  const change: Patch = (p) => { set(p); setRun((n) => n + 1); };
  return (
    <>
      <section className="stage">
        <div className="stagebox"><div key={run} className="op"><Frame className="pad"><div className="hd big">{t('anim.window')}</div><div className="dv" /><p className="mu">{t('anim.about')}</p></Frame></div></div>
        <button type="button" className="btn main" onClick={() => setRun((n) => n + 1)}>{t('anim.again')}</button>
      </section>
      <section>
        <Switch name={t('anim.on')} hint={t('anim.onHint')} on={s.anim} set={(anim) => change({ anim })} />
        <Choice name={t('anim.open')} value={s.open} list={opts('open')} set={(v) => change({ open: v })} />
        <Choice name={t('anim.speed')} value={s.speed} list={opts('speed')} set={(speed) => change({ speed })} />
        <Switch name={t('anim.amb')} hint={t('anim.ambHint')} on={s.amb} set={(amb) => set({ amb })} />
        <Switch name={t('anim.flow')} hint={t('anim.flowHint')} on={s.flow} set={(flow) => set({ flow })} />
        <Switch name={t('anim.sys')} hint={t('anim.sysHint')} on={s.sysMotion} set={(sysMotion) => set({ sysMotion })} />
      </section>
    </>
  );
}

function Cards({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  const views = VIEWS.map((v) => [v, t(`opt.view.${v}`)] as const);
  const kinds = [['cardChar', 'char'], ['cardItem', 'item'], ['cardMagic', 'magic'], ['cardPlace', 'place'], ['cardOther', 'other']] as const;
  const change = (i: number, patch: Partial<Aspect>) => set({ aspects: s.aspects.map((a, k) => (k === i ? { ...a, ...patch } : a)) });
  return (
    <>
      <section>
        <h2 className="hd">{t('cardset.views')}</h2>
        {kinds.map(([key, word]) => <Choice key={key} name={t(`cardset.${word}`)} value={s[key]} list={views} set={(v) => set({ [key]: v })} />)}
      </section>
      <section><Switch name={t('cardset.tip')} hint={t('cardset.tipHint')} on={s.cardTip} set={(cardTip) => set({ cardTip })} /></section>
      <section>
        <h2 className="hd">{t('cardset.aspects')}</h2>
        <p className="mu">{t('cardset.aspectsHint')}</p>
        <div className="aspectlist">
          {s.aspects.map((a, i) => <AspectRow key={a.name} aspect={a} taken={s.aspects.filter((_, k) => k !== i).map((x) => x.name)} set={(p) => change(i, p)} drop={() => set({ aspects: s.aspects.filter((_, k) => k !== i) })} />)}
        </div>
        <div className="acts left"><button type="button" className="btn" onClick={() => { let name = t('cardset.newAspect'); for (let n = 2; s.aspects.some((a) => a.name === name); n++) name = `${t('cardset.newAspect')} ${n}`; set({ aspects: [...s.aspects, { name, color: '#b79cff' }] }); }}>{t('cardset.addAspect')}</button></div>
      </section>
    </>
  );
}
/** Переименованный аспект меняется и в карточках открытого проекта: иначе они потеряли бы цвет. */
function AspectRow({ aspect, taken, set, drop }: { aspect: Aspect; taken: string[]; set: (p: Partial<Aspect>) => void; drop: () => void }) {
  const t = useT();
  const [name, setName] = useState(aspect.name);
  const save = () => {
    const next = name.trim();
    if (!next || taken.includes(next)) return setName(aspect.name);
    if (next === aspect.name) return;
    for (const c of useWorld.getState().all) if (c.data.aspect === aspect.name) patchCard(c.path, { aspect: next });
    set({ name: next });
  };
  return (
    <div className="aspectrow">
      <input type="color" value={aspect.color} aria-label={`${t('card.colour')}: ${aspect.name}`} onChange={(e) => set({ color: e.target.value })} />
      <input value={name} maxLength={40} aria-label={t('cardset.aspectName')} spellCheck={false} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setName(aspect.name); } }} />
      <button type="button" className="ib" aria-label={t('cardset.dropAspect', { name: aspect.name })} title={t('cardset.dropAspect', { name: aspect.name })} onClick={drop}><Icon name="close" size={13} width={2.2} /></button>
    </div>
  );
}

function Models({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  return (
    <>
      <section>
        <h2 className="hd">{t('modelset.format')}</h2>
        <p className="mu">{t('modelset.formatHint')}</p>
        <div className="formats" role="radiogroup" aria-label={t('modelset.format')}>
          {CHOICES.modelFormat.map((f) => <button key={f} type="button" role="radio" aria-checked={s.modelFormat === f} onClick={() => set({ modelFormat: f })}><i /><b>{t(`opt.modelFormat.${f}`)}</b><small>{t(`modelset.${f}`)}</small></button>)}
        </div>
      </section>
      <section>
        <h2 className="hd">{t('modelset.view')}</h2>
        <Switch name={t('modelset.mats')} hint={t('modelset.matsHint')} on={s.modelMats} set={(modelMats) => set({ modelMats })} />
        <Choice name={t('modelset.pixels')} hint={t('modelset.pixelsHint')} value={s.modelPixels} list={opts('modelPixels')} set={(modelPixels) => set({ modelPixels })} />
        <Choice name={t('modelset.light')} value={s.modelLight} list={opts('modelLight')} set={(modelLight) => set({ modelLight })} />
        <Choice name={t('modelset.up')} hint={t('modelset.upHint')} value={s.modelUp} list={opts('modelUp')} set={(modelUp) => set({ modelUp })} />
        <Switch name={t('modelset.spin')} on={s.modelSpin} set={(modelSpin) => set({ modelSpin })} />
        <Switch name={t('modelset.play')} on={s.modelPlay} set={(modelPlay) => set({ modelPlay })} />
      </section>
    </>
  );
}

function Languages({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  const langs = useLang((z) => z.langs);
  const load = async () => useLang.getState().setFiles(await api.dataList('langs'));
  useEffect(() => void load().catch(() => {}), []);
  const fromFile = async () => {
    try {
      const path = await open({ filters: [{ name: 'JSON', extensions: ['json'] }], title: t('lang.load') });
      if (!path) return;
      const name = await api.dataAddFile('langs', path);
      await load();
      set({ lang: `own:${name}` });
    } catch (e) { fail(e); }
  };
  const blank = async () => {
    try {
      const name = await api.dataAdd('langs', t('lang.newName'), template());
      await load();
      toast(t('lang.made', { name: `${name}.json` }), { action: { name: t('lang.openFolder'), run: () => void api.dataReveal('langs').catch(fail) } });
    } catch (e) { fail(e); }
  };
  return (
    <>
      <section className="langs">
        {langs.map((l) => (
          <button key={l.id} type="button" role="radio" aria-checked={s.lang === l.id} onClick={() => set({ lang: l.id })}>
            <i /><b>{l.name}</b><small>{l.own ? t('lang.done', { n: l.done, all: KEYS.length }) : t('lang.built')}</small>
          </button>
        ))}
        <div className="acts left">
          <button type="button" className="btn main" onClick={() => void fromFile()}>{t('lang.load')}</button>
          <button type="button" className="btn" onClick={() => void blank()}>{t('lang.blank')}</button>
          <button type="button" className="btn" onClick={() => void api.dataReveal('langs').catch(fail)}>{t('lang.openFolder')}</button>
        </div>
      </section>
      <section><Switch name={t('lang.fallback')} hint={t('lang.fallbackHint')} on={s.fallback} set={(fallback) => set({ fallback })} /></section>
      <section>
        <h2 className="hd">{t('lang.file')}</h2>
        <p className="mu">{t('lang.fileAbout')}</p>
        <pre>{`{\n  "_name": "${t('lang.newName')}",\n  "tree.newFile": "${t('tree.newFile')}",\n  "tree.newFolder": "${t('tree.newFolder')}",\n  "status.saved": "${t('status.saved')}"\n}`}</pre>
      </section>
    </>
  );
}

/** Имена клавиш на языке программы. */
export const comboText = (combo: string) => {
  const t = tr();
  const names: Record<string, Key> = {
    Space: 'key.Space', ArrowLeft: 'key.ArrowLeft', ArrowRight: 'key.ArrowRight', ArrowUp: 'key.ArrowUp', ArrowDown: 'key.ArrowDown', Delete: 'key.Delete',
    Mouse3: 'key.Mouse3', Mouse4: 'key.Mouse4', Mouse5: 'key.Mouse5',
  };
  const last = /(?:^|\+)(Space|Arrow\w+|Delete|Mouse[345])$/.exec(combo)?.[1];
  return last ? combo.slice(0, -last.length) + t(names[last]!) : combo;
};

function KeyList({ s, set }: { s: All; set: Patch }) {
  const t = useT();
  const [rec, setRec] = useState<Action | null>(null);
  const [bad, setBad] = useState<Action | null>(null);
  const [badMouse, setBadMouse] = useState(false);
  const put = (a: Action, combo: string) => set({ keys: { ...s.keys, [a]: combo } });
  const take = (a: Action, combo: string | null) => {
    if (!combo) return;
    if (!allowed(combo, a)) { setBadMouse(isMouse(combo)); return setBad(a); }
    put(a, combo);
    setBad(null);
    setRec(null);
  };
  const took = useRef(take);
  took.current = take;
  // Средняя и боковые кнопки мыши записываются, где бы ни стоял курсор: подсказка об ошибке сдвигает кнопку из-под него.
  useEffect(() => {
    if (!rec) return;
    const press = (e: MouseEvent) => {
      const combo = mouseComboOf(e);
      if (!combo) return;
      e.preventDefault();
      e.stopPropagation();
      took.current(rec, combo);
    };
    addEventListener('mousedown', press, true);
    return () => { removeEventListener('mousedown', press, true); };
  }, [rec]);
  return (
    <section>
      <p className="mu">{t('keys.about')}</p>
      {ACTIONS.map((a) => (
        <div key={a} className="setrow">
          <div className="settext">{t(`action.${a}`)}</div>
          <span className="bad">{bad === a ? t(badMouse ? 'keys.needMod' : 'keys.needCtrl') : rec !== a && clashes(s.keys, a) ? t('keys.taken') : ''}</span>
          <button
            type="button" data-recording={rec === a || undefined} className="combo" aria-label={t('keys.change', { name: t(`action.${a}`), keys: comboText(s.keys[a]) })} onClick={() => { setRec(a); setBad(null); }} onBlur={() => setRec((r) => (r === a ? null : r))}
            onKeyDown={(e) => {
              if (rec !== a) return;
              e.preventDefault();
              e.stopPropagation();
              if (e.key === 'Escape') return setRec(null);
              if (e.key === 'Backspace') { put(a, ''); return setRec(null); }
              take(a, comboOf(e.nativeEvent));
            }}

          >{rec === a ? t('keys.press') : comboText(s.keys[a]) || <Icon name="close" size={12} />}</button>
        </div>
      ))}
    </section>
  );
}

/** Версия программы и проверка обновлений. */
function Updates({ on, set }: { on: boolean; set: (v: boolean) => void }) {
  const t = useT();
  const [version, setVersion] = useState('');
  const u = useUpdate();
  useEffect(() => { getVersion().then(setVersion, () => {}); }, []);
  const status: Record<Phase, string> = {
    idle: '', checking: t('update.checking'), none: t('update.none'), ready: t('update.found', { v: u.version }),
    loading: t('update.progress', { n: u.total ? Math.round((u.got / u.total) * 100) : 0 }), failed: t('update.failed'),
  };
  const busy = u.phase === 'checking' || u.phase === 'loading';
  return (
    <section>
      <Switch name={t('update.auto')} hint={t('update.autoHint')} on={on} set={set} />
      <Row name={t('update.version', { v: version || '…' })} hint={status[u.phase] || undefined}>
        {u.phase === 'ready'
          ? <button type="button" className="btn main" onClick={() => void installUpdate()}>{t('update.install')}</button>
          : <button type="button" className="btn" disabled={busy} onClick={() => void checkUpdate(true)}>{t('update.check')}</button>}
      </Row>
    </section>
  );
}
