import { describe, expect, it, vi } from 'vitest';
import type { Entry } from '../src/core/types';

vi.mock('../src/core/api', () => ({ api: { settingsSave: async () => {} }, fileUrl: () => '' }));
const L = await import('../src/core/links');
await import('../src/core/store');

const entry = (path: string, dir = false): Entry => ({ path, dir, size: 1, time: 1 });

describe('разбор ссылок', () => {
  it('читает ссылки и вставки так же, как ядро', () => {
    const text = 'Начало [[Спор чародеев]], потом ![[Удар.wav]] и [[Схемы/Перемирие|мир]] [[ ]] [[нет';
    expect(L.parseLinks(text).map((l) => [text.slice(l.tFrom, l.tTo), l.embed, l.extra])).toEqual([
      ['Спор чародеев', false, null], ['Удар.wav', true, null], ['Схемы/Перемирие', false, 'мир'],
    ]);
    expect(L.parseLinks('[[a]b]] [x] [[|y]]')).toEqual([]);
    const odd = '[[[Рыцарь]]';
    expect(L.parseLinks(odd).map((l) => odd.slice(l.tFrom, l.tTo))).toEqual(['Рыцарь']);
    const [one] = L.parseLinks('ab ![[ Кадры боя |мини]]', 10);
    expect(one).toMatchObject({ from: 13, to: 34, embed: true, target: 'Кадры боя', extra: 'мини' });
  });

  it('понимает вид кадра на обоих языках', () => {
    expect(L.viewOfExtra('мини')).toBe('mini');
    expect(L.viewOfExtra(' Hidden ')).toBe('hidden');
    expect(L.viewOfExtra('крупно')).toBe('big');
    expect(L.viewOfExtra('спор')).toBeNull();
    expect(L.labelOf({ target: 'Схемы/Перемирие', extra: 'мир' }, null)).toBe('мир');
    expect(L.labelOf({ target: 'Кадры боя', extra: 'мини' }, 'Раскадровки/Кадры боя')).toBe('Кадры боя');
    expect(L.labelOf({ target: 'Серия 1, план', extra: null }, 'Сценарий/Серия 1, план.md')).toBe('Серия 1, план');
  });
});

describe('цель ссылки', () => {
  const all = new L.Targets([
    entry('Схемы/Серия 1/Основная линия/Спор чародеев', true),
    entry('Схемы/Серия 1/Основная линия (копия)/Спор чародеев', true),
    entry('Аудио/Эффекты/Удар кристалла.wav'),
    entry('Сценарий/Серия 1, план.md'),
    entry('Мир/Персонажи/Рыцарь', true),
    entry('Мир/Персонажи/Рыцарь/Модели/рыцарь', true),
    entry('Реплики/Рыцарь.md'),
    entry('.скрытое/Рыцарь', true),
  ]);

  it('ищет по концу пути, как ядро', () => {
    expect(all.resolve('спор чародеев')).toBe('Схемы/Серия 1/Основная линия/Спор чародеев');
    expect(all.resolve('Основная линия (копия)/Спор чародеев')).toBe('Схемы/Серия 1/Основная линия (копия)/Спор чародеев');
    expect(all.resolve('Удар кристалла.wav')).toBe('Аудио/Эффекты/Удар кристалла.wav');
    expect(all.resolve('Серия 1, план')).toBe('Сценарий/Серия 1, план.md');
    expect(all.resolve(' /Рыцарь/ ')).toBe('Мир/Персонажи/Рыцарь');
    // Точное имя важнее заметки с тем же именем.
    expect(all.resolve('Реплики/Рыцарь')).toBe('Реплики/Рыцарь.md');
    expect(all.resolve('Рыцарь.md')).toBe('Реплики/Рыцарь.md');
    expect(all.resolve('царь')).toBeNull();
    expect(all.resolve('')).toBeNull();
  });

  it('вставляет самую короткую однозначную цель', () => {
    expect(all.linkTo('Схемы/Серия 1/Основная линия/Спор чародеев')).toBe('Основная линия/Спор чародеев');
    expect(all.linkTo('Аудио/Эффекты/Удар кристалла.wav')).toBe('Удар кристалла.wav');
    expect(all.linkTo('Мир/Персонажи/Рыцарь')).toBe('Рыцарь');
    expect(all.linkTo('Сценарий/Серия 1, план.md')).toBe('Серия 1, план');
    expect(all.linkTo('Реплики/Рыцарь.md')).toBe('Реплики/Рыцарь');
    expect(all.resolve(all.linkTo('Мир/Персонажи/Рыцарь/Модели/рыцарь'))).toBe('Мир/Персонажи/Рыцарь/Модели/рыцарь');
  });

  it('собирает упоминания по целям, вставки не считаются', () => {
    const entries = [entry('Схемы/С/Л/Спор', true), entry('Сценарий/план.md'), entry('Аудио/Удар.wav')];
    const map = L.mentionMap([
      { file: 'Сценарий/план.md', line: 2, target: 'Спор', embed: false },
      { file: 'Сценарий/план.md', line: 5, target: 'Удар.wav', embed: true },
      { file: 'Сценарий/план.md', line: 7, target: 'Нет такого', embed: false },
    ], entries);
    expect([...map.keys()]).toEqual(['Схемы/С/Л/Спор']);
    expect(map.get('Схемы/С/Л/Спор')![0]!.line).toBe(2);
  });
});
