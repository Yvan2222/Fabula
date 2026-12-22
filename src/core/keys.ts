/** Сочетания хранятся как «Ctrl+Shift+N». Буква берётся по месту клавиши, поэтому русская раскладка не мешает. */
export const ACTIONS = ['find', 'findDoc', 'newFile', 'newFolder', 'save', 'closeTab', 'nextTab', 'prevTab', 'tree', 'rename', 'bold', 'italic', 'settings', 'moment', 'twig', 'onlyMain', 'undo', 'redo', 'insert'] as const;
export type Action = (typeof ACTIONS)[number];
export type Keys = Record<Action, string>;

export const DEFAULT_KEYS: Keys = {
  find: 'Ctrl+P', findDoc: 'Ctrl+F', newFile: 'Ctrl+N', newFolder: 'Ctrl+Shift+N', save: 'Ctrl+S', closeTab: 'Ctrl+W',
  nextTab: 'Ctrl+Tab', prevTab: 'Ctrl+Shift+Tab', tree: 'Ctrl+\\', rename: 'F2', bold: 'Ctrl+B', italic: 'Ctrl+I', settings: 'Ctrl+,',
  moment: 'N', twig: 'B', onlyMain: 'M', undo: 'Ctrl+Z', redo: 'Ctrl+Shift+Z', insert: 'Ctrl+Space',
};

/** Работают только на схеме, поэтому им можно дать и одну букву. */
const ON_GRAPH: ReadonlySet<Action> = new Set(['moment', 'twig', 'onlyMain', 'undo', 'redo']);
export const onGraph = (a: Action) => ON_GRAPH.has(a);

const SIGNS: Record<string, string> = {
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', IntlBackslash: '\\', NumpadAdd: 'Num+', NumpadSubtract: 'Num-',
};
const MODIFIERS = ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock'];

export type KeyLike = Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>;

export function comboOf(e: KeyLike): string | null {
  if (MODIFIERS.includes(e.key)) return null;
  const key = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : /^Digit\d$/.test(e.code) ? e.code.slice(5) : (SIGNS[e.code] ?? (e.code === 'Space' ? 'Space' : e.key));
  if (!key || key === 'Dead' || key === 'Unidentified') return null;
  return [(e.ctrlKey || e.metaKey) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

/** Одиночная буква годится только для схемы: в остальных местах ею печатают текст. */
export const allowed = (combo: string, a?: Action) => /^(Ctrl|Alt)\+/.test(combo) || /^(Shift\+)?F\d{1,2}$/.test(combo) || (!!a && onGraph(a) && /^(Shift\+)?[A-Z0-9]$/.test(combo));

export const actionFor = (keys: Keys, combo: string): Action | null => ACTIONS.find((a) => keys[a] === combo) ?? null;
export const clashes = (keys: Keys, a: Action) => ACTIONS.some((b) => b !== a && keys[a] !== '' && keys[b] === keys[a]);

/** Служебные сочетания браузера, которые в программе перезагрузили бы окно или открыли печать. */
const BROWSER = new Set(['F5', 'Ctrl+F5', 'Ctrl+R', 'Ctrl+Shift+R', 'Ctrl+P', 'Ctrl+J', 'Ctrl+H', 'Ctrl+U', 'Ctrl+O', 'Ctrl+G', 'F3', 'F7', 'Ctrl+Shift+P', 'Alt+ArrowLeft', 'Alt+ArrowRight']);
export const isBrowserKey = (combo: string) => BROWSER.has(combo);
