import { openSearchPanel } from '@codemirror/search';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect, useState } from 'react';
import { api } from './core/api';
import { docs } from './core/docs';
import { useLang, useT } from './core/i18n';
import { CATALOG } from './core/graph';
import { actionFor, comboOf, isBrowserKey, mouseComboOf, onGraph, type Action } from './core/keys';
import { derive, lum } from './core/look';
import { bringTo, pastePicture, spotNow, spotOf, stepAt } from './core/node';
import { isScheme, placeOf, useSchemes } from './core/schemes';
import { flushSettings, paletteOf, setting, useSettings, useThemes } from './core/settings';
import { closeTab, currentDir, fail, housekeeping, importFiles, leave, onDisk, openProject, refresh, startDraft, stepTab, useApp } from './core/store';
import { isInside, kindOf, stemOf } from './core/tree';
import { canShow, cardOf, HOME, sectionOf, useWorld, WORLD } from './core/world';
import { Rail, Status } from './parts/Bars';
import { CardFullLayer } from './parts/Card';
import { CardTipLayer } from './parts/CardTip';
import { NodeTipLayer } from './parts/Inline';
import { InsertMenu } from './parts/InsertMenu';
import { toggleWheel, Wheel } from './parts/Wheel';
import { HelpLayer, toggleHelp, useHelp } from './parts/Help';
import { startTour, tourOn, TourLayer } from './parts/Tour';
import { watchUpdates } from './core/update';
import { Editor } from './parts/Editor';
import { Graph, graphAction } from './parts/Graph';
import { LightLayer } from './parts/Media';
import { ModelPage } from './parts/Model';
import { newCard, NewCardLayer } from './parts/NewCard';
import { NewSchemeLayer } from './parts/NewScheme';
import { PinPickerLayer } from './parts/PinPicker';
import { SchemeCatalog } from './parts/Schemes';
import { newWords, wrap } from './parts/markdown';
import { Palette } from './parts/Palette';
import { SettingsScreen } from './parts/Settings';
import { NewProjectLayer, Start } from './parts/Start';
import { Tabs } from './parts/Tabs';
import { Tree } from './parts/Tree';
import { ImageView, MediaView, OtherView } from './parts/Viewers';
import { WorldCatalog } from './parts/World';
import { hitAt, sameOver } from './ui/drop';
import { Guard } from './ui/Guard';
import { AskLayer, MenuLayer, ToastLayer } from './ui/Layers';

const SPEED = { slow: '1.8', mid: '1', fast: '.5' };

/** Переносит настройки вида на страницу: цвета становятся переменными, остальное — метками для frames.css. */
function useLook() {
  const s = useSettings((z) => z.s);
  const files = useThemes((z) => z.list);
  useEffect(() => {
    const root = document.documentElement;
    const shades = derive(paletteOf(s, files));
    for (const [k, v] of Object.entries(shades)) root.style.setProperty(`--${k}`, v);
    root.style.setProperty('--sp', SPEED[s.speed]);
    root.style.background = shades.bg!;
    root.style.colorScheme = lum(shades.tx!) > lum(shades.bg!) ? 'dark' : 'light';
    Object.assign(root.dataset, { theme: s.style, corner: s.corner, font: s.font, open: s.open, fx: s.anim ? 'full' : 'off', amb: s.amb ? 'on' : 'off', flow: s.flow ? 'on' : 'off', sys: s.sysMotion ? 'on' : 'off' });
  }, [s, files]);
  useEffect(() => void getCurrentWebview().setZoom(s.scale / 100).catch(() => {}), [s.scale]);
}

function act(a: Action) {
  const app = useApp.getState();
  const set = useApp.setState;
  if (a === 'settings') return set({ section: app.section ? null : 'look' });
  if (a === 'help') return toggleHelp();
  if (!app.project) return;
  switch (a) {
    case 'find': return set({ palette: !app.palette });
    case 'findDoc': return void (docs.view && openSearchPanel(docs.view));
    case 'newFile': return startDraft({ mode: 'file', dir: currentDir() });
    case 'newFolder': return startDraft({ mode: 'folder', dir: currentDir() });
    case 'save': return void docs.flush();
    case 'closeTab': return void (app.active && closeTab(app.active));
    case 'nextTab': return stepTab(1);
    case 'prevTab': return stepTab(-1);
    case 'tree': return useSettings.getState().set({ treeOpen: !setting().treeOpen });
    case 'undo': case 'redo': { const now = isScheme(app.active ?? '') ? null : spotNow(); if (now) return stepAt(now, a === 'undo'); return void graphAction(a); }
    case 'moment': case 'twig': case 'onlyMain': return void graphAction(a);
    case 'rename': { if (document.activeElement?.closest('.graph') && graphAction(a)) return; const path = app.picked.at(-1) ?? app.active; return void (path && startDraft({ mode: 'rename', path })); }
    case 'bold': return void (docs.view && wrap(docs.view, '**'));
    case 'italic': return void (docs.view && wrap(docs.view, '*'));
    case 'insert': return toggleWheel(docs.view);
  }
}

function useKeyboard() {
  useEffect(() => {
    // Одно правило для клавиш и кнопок мыши: сочетание → действие, с теми же запретами.
    const fire = (e: KeyboardEvent | MouseEvent, combo: string | null, typed: boolean) => {
      // В настройках сейчас записывают новое сочетание или идёт обучение: сочетание не должно сработать как действие.
      if (document.querySelector('[data-recording]') || tourOn()) return;
      if (!combo) return;
      const a = actionFor(setting().keys, combo);
      if (!a) {
        if (isBrowserKey(combo)) e.preventDefault();
        return;
      }
      // Клавиши схемы молчат там, где печатают: в тексте это обычные буквы и обычная отмена. Кнопки мыши ничего не печатают.
      const at = useApp.getState().active ?? '';
      const there = isScheme(at) || ((a === 'undo' || a === 'redo') && !!(placeOf(at) || cardOf(at)));
      if (onGraph(a) && (!there || (typed && (e.target as HTMLElement | null)?.closest?.('input:not([type=checkbox],[type=color],[type=range]),textarea,.cm-content,.tree')))) return;
      // Подсказки закрываются той же клавишей, что их открыла.
      if (a === 'help' && useHelp.getState().open) { e.preventDefault(); return toggleHelp(); }
      const { ask, menu, section, palette } = useApp.getState();
      const busy = ask || menu || document.querySelector('.modal:not(.find), .light, .cardfull');
      e.preventDefault();
      // Поверх открыто окно: работают только клавиши, которые его же и закрывают.
      if (busy || (section && a !== 'settings') || (palette && a !== 'find')) return;
      if ((a === 'bold' || a === 'italic') && !(document.activeElement?.closest('.cm-content'))) return;
      e.stopPropagation();
      act(a);
    };
    const down = (e: KeyboardEvent) => fire(e, comboOf(e), true);
    const press = (e: MouseEvent) => fire(e, mouseComboOf(e), false);
    // Боковые кнопки мыши в окне браузера листают историю. Здесь это ничего не даёт и только сбивает, поэтому глушим всегда.
    const side = (e: MouseEvent) => { if (e.button === 3 || e.button === 4) e.preventDefault(); };
    const menu = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('input,textarea,.cm-content,pre')) e.preventDefault(); };
    // Картинка из буфера обмена становится референсом открытой ноды или карточки.
    const paste = (e: ClipboardEvent) => {
      const file = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
      const now = file && spotNow();
      if (!now || !file || e.clipboardData?.types.includes('text/plain') || document.querySelector('.veil, .light, .settings')) return;
      e.preventDefault();
      void pastePicture(now, file);
    };
    addEventListener('keydown', down, true);
    addEventListener('mousedown', press, true);
    addEventListener('mouseup', side, true);
    addEventListener('auxclick', side, true);
    addEventListener('contextmenu', menu);
    addEventListener('paste', paste, true);
    return () => {
      removeEventListener('paste', paste, true); removeEventListener('keydown', down, true); removeEventListener('contextmenu', menu);
      removeEventListener('mousedown', press, true); removeEventListener('mouseup', side, true); removeEventListener('auxclick', side, true);
    };
  }, []);
}

/** Файлы из Проводника, брошенные не на ноду. Модель без карточки осталась бы без материалов, поэтому для неё сразу предлагаем карточку. */
function dropFiles(paths: string[], dir: string | null) {
  const models = paths.every(canShow);
  const card = dir ? useWorld.getState().all.find((c) => isInside(dir, c.path)) : undefined;
  if (card && paths.some(canShow)) return void bringTo({ path: card.path, name: card.name }, paths, null);
  if (dir === WORLD || (models && !card && (!dir || isInside(dir, HOME)))) {
    const section = dir && dir !== WORLD ? sectionOf(dir) : '';
    return newCard({ name: stemOf(paths[0]!.replaceAll('\\', '/')), files: paths, ...(section ? { section } : {}) });
  }
  void importFiles(paths, dir || null);
}

/** Связь с окном и диском: закрытие, чужие правки, файлы из Проводника. */
function useWindow() {
  const [drop, setDrop] = useState(false);
  useEffect(() => {
    const win = getCurrentWindow();
    let closing = false;
    const offs = [
      win.onCloseRequested(async (e) => {
        e.preventDefault();
        if (closing) return;
        closing = true;
        const ok = await leave();
        closing = false;
        if (!ok) return;
        await flushSettings().catch(() => {});
        await win.destroy();
      }),
      listen<string[]>('disk', (e) => void onDisk(e.payload)),
      getCurrentWebview().onDragDropEvent(({ payload: p }) => {
        if (!useApp.getState().project) return;
        if (p.type === 'leave') { setDrop(false); useApp.setState({ over: null, pinOver: null }); return; }
        const r = window.devicePixelRatio;
        const { pin, dir } = hitAt(p.position.x / r, p.position.y / r);
        const hit = dir ?? null;
        if (p.type === 'drop') {
          setDrop(false);
          useApp.setState({ over: null, pinOver: null });
          const spot = pin && spotOf(pin.node);
          if (spot) void bringTo(spot, p.paths, pin.slot);
          else dropFiles(p.paths, hit);
        } else {
          setDrop(true);
          const now = useApp.getState();
          if (now.over !== hit || !sameOver(now.pinOver, pin)) useApp.setState({ over: hit, pinOver: pin });
        }
      }),
    ];
    const blur = () => void docs.flush();
    addEventListener('blur', blur);
    const hourly = setInterval(() => void housekeeping(), 60 * 60 * 1000);
    return () => {
      removeEventListener('blur', blur);
      clearInterval(hourly);
      offs.forEach((o) => void o.then((f) => f()));
    };
  }, []);
  return drop;
}

function View({ path }: { path: string }) {
  const scheme = useSchemes((s) => s.all.some((x) => x.path === path));
  if (path === CATALOG) return <SchemeCatalog />;
  if (path === WORLD) return <WorldCatalog />;
  if (scheme || isScheme(path)) return <Graph path={path} />;
  switch (kindOf(path)) {
    case 'text': return <Editor key={path} path={path} />;
    case 'image': return <ImageView key={path} path={path} />;
    case 'audio': case 'video': return <MediaView key={path} path={path} />;
    case 'model': return canShow(path) ? <ModelPage key={path} path={path} /> : <OtherView key={path} path={path} />;
    default: return <OtherView key={path} path={path} />;
  }
}

/** Неровности для рамки «Живая линия». */
const Pencil = () => (
  <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}>
    {([['fbA', 3], ['fbB', 11], ['fbC', 27]] as const).map(([id, seed]) => (
      <filter key={id} id={id} x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves={2} seed={seed} /><feDisplacementMap in="SourceGraphic" scale={5} /></filter>
    ))}
  </svg>
);

export function App() {
  const t = useT();
  const { project, active, section, palette, over, pinOver, busy } = useApp();
  const { lang, fallback, hidden, watch, treeOpen } = useSettings((z) => z.s);
  const langs = useLang((z) => z.langs);
  const [ready, setReady] = useState(false);
  useLook();
  useKeyboard();
  const drop = useWindow();

  useEffect(() => {
    void (async () => {
      const last = setting().reopen ? setting().recent[0] : undefined;
      if (last) {
        const ok = await openProject(last.path);
        if (!ok) useApp.setState({ project: null });
      }
      setReady(true);
      if (!setting().tourSeen) startTour();
      watchUpdates();
    })();
  }, []);

  useEffect(() => {
    useLang.getState().use(lang, fallback);
    docs.apply([newWords()]);
  }, [lang, fallback, langs]);
  useEffect(() => void getCurrentWindow().setTitle(project ? `${project.name} — ${t('app.name')}` : t('app.name')).catch(() => {}), [project, t]);
  useEffect(() => void refresh(), [hidden]);
  useEffect(() => { if (useApp.getState().project) api.watch(watch).catch(fail); }, [watch]);

  if (!ready) return <Pencil />;
  return (
    <div className="app">
      <Pencil />
      <Rail />
      {project ? (
        <>
          {treeOpen && <Tree />}
          <main className="work">
            <Tabs />
            <div className="view">{active ? <Guard key={active}><View path={active} /></Guard> : <div className="empty"><h2 className="hd">{t('work.empty')}</h2><p>{t('work.emptyHint', { keys: setting().keys.find })}</p></div>}</div>
            <Status />
          </main>
        </>
      ) : <Start />}
      {(drop || pinOver) && <div className="dropnote op">{pinOver ? t('drop.pin', { name: spotOf(pinOver.node)?.name ?? '' }) : over === WORLD ? t('drop.card') : over ? t('drop.into', { name: over }) : t('drop.sort')}</div>}
      {palette && project && <Palette />}
      {section && <Guard><SettingsScreen section={section} /></Guard>}
      <NewProjectLayer />
      <CardFullLayer />
      <CardTipLayer />
      <NodeTipLayer />
      <InsertMenu />
      <Wheel />
      <HelpLayer />
      <TourLayer />
      <NewSchemeLayer />
      <NewCardLayer />
      <PinPickerLayer />
      <LightLayer />
      <AskLayer />
      <MenuLayer />
      <ToastLayer />
      {busy && <div className="busy" aria-hidden="true" />}
    </div>
  );
}
