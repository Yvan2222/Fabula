import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KEYS, readLang, template, translator, useLang } from '../src/core/i18n';
import { actionFor, allowed, clashes, comboOf, DEFAULT_KEYS, mouseComboOf } from '../src/core/keys';
import { noteName } from '../src/core/record';
import { contrast, derive, PALETTES, parsePalette } from '../src/core/look';
import { DEFAULTS, paletteOf, readSettings } from '../src/core/settings';
import { build, catalogOf, dirOf, extOf, follow, hasCatalogs, homeFor, kindOf, match, rows, stemOf, topmost } from '../src/core/tree';
import type { Entry } from '../src/core/types';
import en from '../src/lang/en.json';
import { GLYPHS, wordPaths } from '../src/parts/Logo';
import ru from '../src/lang/ru.json';

const file = (path: string, time = 0): Entry => ({ path, dir: false, size: 1, time });
const dir = (path: string): Entry => ({ path, dir: true, size: 0, time: 0 });

describe('цвет', () => {
  it('во всех готовых темах текст читается', () => {
    for (const [name, p] of Object.entries(PALETTES)) {
      const d = derive(p);
      for (const bg of ['bg', 'side', 'rail', 'panel', 'raise', 'sel']) {
        expect(contrast(d.tx!, d[bg]!), `${name}: текст на ${bg}`).toBeGreaterThan(4.5);
        expect(contrast(d.mu!, d[bg]!), `${name}: подпись на ${bg}`).toBeGreaterThan(4.5);
      }
      expect(contrast(d.ink!, d.acc!), `${name}: кнопка`).toBeGreaterThan(4.5);
      expect(contrast(d.chipInk!, d.chip!), `${name}: плашка`).toBeGreaterThan(4.5);
    }
  });
  it('тема из файла: берёт верное, остальное дополняет', () => {
    const p = parsePalette({ name: 'x', acc: '#112233', bg: 'red', text: 5, say: '#ABCDEF' })!;
    expect([p.acc, p.bg, p.say, p.text]).toEqual(['#112233', PALETTES.violet.bg, '#ABCDEF', PALETTES.violet.text]);
    for (const bad of [null, 5, 'x', [], {}, { 'tree.newFile': 'x' }]) expect(parsePalette(bad)).toBeNull();
  });
});

describe('клавиши', () => {
  const key = (code: string, k: string, m: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ code, key: k, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });
  it('русская раскладка даёт то же сочетание', () => {
    expect(comboOf(key('KeyP', 'з', { ctrlKey: true }))).toBe('Ctrl+P');
    expect(comboOf(key('Comma', 'б', { ctrlKey: true }))).toBe('Ctrl+,');
    expect(comboOf(key('Backslash', '\\', { ctrlKey: true }))).toBe('Ctrl+\\');
    expect(comboOf(key('Tab', 'Tab', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Tab');
    expect(comboOf(key('ControlLeft', 'Control', { ctrlKey: true }))).toBeNull();
  });
  it('находит действие, совпадения и негодные сочетания', () => {
    expect(actionFor(DEFAULT_KEYS, 'Ctrl+P')).toBe('find');
    expect(actionFor(DEFAULT_KEYS, 'Ctrl+Y')).toBeNull();
    expect(clashes(DEFAULT_KEYS, 'find')).toBe(false);
    expect(clashes({ ...DEFAULT_KEYS, save: 'Ctrl+P' }, 'find')).toBe(true);
    expect(clashes({ ...DEFAULT_KEYS, save: '', find: '' }, 'find')).toBe(false);
    expect(['A', 'Shift+A', 'Space', 'F12x'].map((c) => allowed(c))).toEqual([false, false, false, false]);
    expect([allowed('N', 'moment'), allowed('N', 'save'), allowed('Space', 'moment')]).toEqual([true, false, false]);
    expect(['Ctrl+A', 'Alt+Space', 'F2', 'Shift+F5'].map((c) => allowed(c))).toEqual([true, true, true, true]);
  });
  it('кнопки мыши: средняя и боковые', () => {
    const btn = (button: number, m: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) => ({ button, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...m });
    expect([1, 3, 4].map((b) => mouseComboOf(btn(b)))).toEqual(['Mouse3', 'Mouse4', 'Mouse5']);
    expect(mouseComboOf(btn(4, { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+Mouse5');
    // Левая и правая кнопки нужны для работы, их не занимаем.
    expect([mouseComboOf(btn(0)), mouseComboOf(btn(2, { ctrlKey: true }))]).toEqual([null, null]);
    // Боковые годятся сами по себе, средней нужен модификатор: ею двигают схему и закрывают вкладки.
    expect(['Mouse4', 'Mouse5', 'Alt+Mouse4'].map((c) => allowed(c, 'insert'))).toEqual([true, true, true]);
    expect(['Mouse3', 'Ctrl+Mouse3', 'Shift+Mouse3'].map((c) => allowed(c, 'insert'))).toEqual([false, true, true]);
    expect(actionFor({ ...DEFAULT_KEYS, insert: 'Mouse4' }, 'Mouse4')).toBe('insert');
  });
});

describe('аудиозаметки', () => {
  it('имя начинается с дня и времени записи', () => {
    const at = new Date(2026, 11, 22, 9, 5);
    expect(noteName('Спор чародеев', at)).toBe('Заметка 22.12, 09.05 — Спор чародеев.wav');
    expect(noteName('План: 1/2', at)).toBe('Заметка 22.12, 09.05 — План 1 2.wav');
    expect(noteName('  ', at)).toBe('Заметка 22.12, 09.05.wav');
  });
});

describe('настройки', () => {
  it('пустой и испорченный файл дают обычные настройки', () => {
    for (const bad of [null, '', '{', '[]', '{"docSize":"big","style":"x","anim":1,"keys":5,"recent":{}}']) expect({ ...readSettings(bad), tourSeen: false }).toEqual(DEFAULTS);
  });
  it('обучение показывается только при самом первом запуске', () => {
    expect(readSettings(null).tourSeen).toBe(false);
    expect(readSettings('{"pal":"gold"}').tourSeen).toBe(true);
    expect(readSettings('{').tourSeen).toBe(true);
    expect(readSettings('{"tourSeen":false}').tourSeen).toBe(false);
  });
  it('верное берёт, числа держит в границах, лишнее отбрасывает', () => {
    const s = readSettings(JSON.stringify({ docSize: 900, copies: -4, style: 'glass', lang: 'en', pal: 'gold', keys: { find: 'Ctrl+K' }, recent: [{ path: 'E:\\a', name: 'a' }, { path: 5 }], чужое: 1 }));
    expect([s.docSize, s.copies, s.style, s.lang, s.pal, s.keys.find, s.keys.save]).toEqual([26, 1, 'glass', 'en', 'gold', 'Ctrl+K', 'Ctrl+S']);
    expect(s.recent).toEqual([{ path: 'E:\\a', name: 'a' }]);
    expect(s).not.toHaveProperty('чужое');
    expect(readSettings(JSON.stringify(s))).toEqual(s);
  });
  it('удалённая тема заменяется фиолетовой', () => {
    expect(paletteOf({ pal: 'file:нет', own: null }, [])).toBe(PALETTES.violet);
    expect(paletteOf({ pal: 'own', own: null }, [])).toBe(PALETTES.violet);
  });
});

describe('каталог', () => {
  const all = [dir('Мир'), dir('Мир/Персонажи'), dir('Референсы'), dir('Сценарий'), dir('Черновики'), file('Сценарий/Серия 10.md'), file('Сценарий/Серия 2.md'), file('заметка.md'), file('Мир/Персонажи/Рыцарь.bbmodel')];
  const tree = build(all);
  it('порядок: каталоги проекта, потом остальное, числа по величине', () => {
    expect(rows(tree, new Set(['Сценарий'])).map((r) => [r.entry.path, r.depth])).toEqual([
      ['Референсы', 0], ['Сценарий', 0], ['Сценарий/Серия 2.md', 1], ['Сценарий/Серия 10.md', 1], ['Мир', 0], ['Черновики', 0], ['заметка.md', 0],
    ]);
  });
  it('имена и виды файлов', () => {
    expect([extOf('a/b.c.MD'), extOf('.git'), extOf('a/без'), stemOf('a/Серия 1, план.md'), dirOf('a'), dirOf('a/b/c')]).toEqual(['md', '', '', 'Серия 1, план', '', 'a/b']);
    expect(['a.md', 'a.PNG', 'a.wav', 'a.mp4', 'a.bbmodel', 'a.zip', 'md'].map(kindOf)).toEqual(['text', 'image', 'audio', 'video', 'model', 'other', 'other']);
    expect([catalogOf('аудио/Музыка/x.mp3'), catalogOf('Разное/x')]).toEqual(['aud', null]);
  });
  it('переезд папки тянет за собой всё внутри, но не соседей', () => {
    const m = [{ from: 'Мир', to: 'Архив/Мир' }];
    expect([follow('Мир/a.md', m), follow('Мир', m), follow('Мир 2/a.md', m)]).toEqual(['Архив/Мир/a.md', 'Архив/Мир', 'Мир 2/a.md']);
    expect(topmost(['a', 'a/b', 'a b', 'c/d'])).toEqual(['a', 'a b', 'c/d']);
  });
  it('брошенный файл идёт в свой каталог, а без него в корень', () => {
    expect(homeFor('C:\\Фото\\меч.png', tree)).toBe('Референсы');
    expect(homeFor('C:\\Звуки\\удар.wav', tree)).toBe('');
    expect(homeFor('C:\\Модели\\меч.obj', tree)).toBe('Мир');
    expect(hasCatalogs(tree)).toBe(false);
  });
  it('поиск: все слова, «ё» как «е», имя важнее папки', () => {
    const list = [file('Мир/Рёв.md'), file('Рев/мир.md'), file('x.md')];
    expect(match(list, 'рев').map((e) => e.path)).toEqual(['Мир/Рёв.md', 'Рев/мир.md']);
    expect(match(list, 'мир рев').length).toBe(2);
    expect(match(list, 'нет')).toEqual([]);
  });
});

describe('язык', () => {
  const src = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? src(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [readFileSync(join(d, e.name), 'utf8')] : []));
  it('в английском те же строки и те же подстановки', () => {
    expect(Object.keys(en)).toEqual(Object.keys(ru));
    const vars = (s: string) => (s.match(/\{\w+\}|\$/g) ?? []).sort();
    for (const k of KEYS) expect(vars(en[k]), k).toEqual(vars(ru[k]));
  });
  it('лишних строк нет', () => {
    const code = src('src').join('\n');
    const made = /^(opt|pal|ink|style|action|set|err|trouble|pick|tour)\.|^node\.(refs|boards|lines|sounds|cards)$|^model\.(bad|empty|packed|gone|nogl)$|^card\.part\.|^cardset\.(char|item|magic|place|other)$|^modelset\.(obj|glb|fbx|bbmodel)$|^rec\.(denied|nomic|failed)$/;
    const unused = KEYS.filter((k) => !made.test(k) && !code.includes(`'${k.replace(/\.(one|few|many)$/, '')}'`));
    expect(unused).toEqual([]);
  });
  it('числа склоняются', () => {
    const t = useLang.getState().t;
    expect([1, 3, 5, 11, 21, 1004].map((n) => t.n('count.words', n).replace(/\s/g, ' '))).toEqual(['1 слово', '3 слова', '5 слов', '11 слов', '21 слово', '1 004 слова']);
  });
  it('свой перевод: считает строки, пропускает чужое, недостающее берёт из русского', () => {
    const l = readLang({ name: 'укр', text: JSON.stringify({ _name: 'Українська', _code: 'uk', 'tree.newFile': 'Новий файл', 'tree.rename': '', нет: 'x', 'tree.delete': 5 }) })!;
    expect([l.name, l.code, l.done]).toEqual(['Українська', 'uk', 1]);
    expect([translator(l, true)('tree.newFile'), translator(l, true)('tree.rename'), translator(l, false)('tree.rename')]).toEqual(['Новий файл', 'Переименовать', 'tree.rename']);
    expect(readLang({ name: 'x', text: '[1]' })).toBeNull();
    expect(readLang({ name: 'x', text: '{' })).toBeNull();
    expect(readLang({ name: 'x', text: '{"_code":"не код"}' })!.code).toBe('ru');
    expect(readLang({ name: 'заготовка', text: template() })!.done).toBe(0);
  });
});

describe('лого', () => {
  it('у каждой буквы строки одной ширины', () => {
    for (const [ch, g] of Object.entries(GLYPHS)) expect(new Set(g.map((r) => r.length)).size, ch).toBe(1);
  });
  it('название рисуется по-русски и по-английски, а незнакомое слово — нет', () => {
    expect(wordPaths('Фабула')?.width).toBe(60);
    expect(wordPaths('Fabula')).not.toBeNull();
    expect(wordPaths('Fábula')).toBeNull();
    expect(wordPaths('')).toBeNull();
  });
});
