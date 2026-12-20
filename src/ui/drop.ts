import type { Slot } from '../core/pins';
import { placeOf } from '../core/schemes';
import type { Spot } from '../core/node';

export type Over = { node: string; slot: Slot | null };
/** Что под курсором: раздел ноды, нода на схеме или папка каталога. */
export function hitAt(x: number, y: number): { pin: Over | null; dir: string | undefined } {
  const el = document.elementFromPoint(x, y);
  const home = el?.closest<HTMLElement>('[data-pin]');
  const node = home?.dataset.pin;
  return { pin: node ? { node, slot: (el!.closest<HTMLElement>('[data-slot]')?.dataset.slot as Slot | undefined) ?? null } : null, dir: el?.closest<HTMLElement>('[data-dir]')?.dataset.dir };
}
export const sameOver = (a: Over | null, b: Over | null) => a?.node === b?.node && a?.slot === b?.slot;
export const spotOf = (node: string): Spot | null => { const place = placeOf(node); return place ? { place, path: node } : null; };
