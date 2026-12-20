import { catalogOf, kindOf, type Catalog } from '../core/tree';
import type { IconName } from './Icon';

const TINT: Record<Exclude<Catalog, null>, string> = {
  ref: 'var(--ref)', scr: 'var(--scr)', say: 'var(--say)', aud: 'var(--aud)', brd: 'var(--brd)', world: 'var(--world)', graph: 'var(--acc)',
};
const ICON: Record<ReturnType<typeof kindOf>, IconName> = { text: 'doc', image: 'img', audio: 'wave', video: 'film', model: 'cube', other: 'file' };

/** Цвет файла говорит, из какого он каталога, значок — что это за файл. */
export const tintOf = (path: string) => {
  const c = catalogOf(path);
  return c ? TINT[c] : 'var(--mu)';
};
export const iconOf = (path: string, dir = false): IconName => (dir ? 'folder' : catalogOf(path) === 'say' && kindOf(path) === 'text' ? 'talk' : ICON[kindOf(path)]);
