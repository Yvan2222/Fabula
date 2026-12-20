import type { AnimationClip, Object3D } from 'three';

/** Прочитанная модель. `front` — куда смотрит лицо: в Blockbench перёд на севере, в остальных форматах на юге. */
export interface Loaded { root: Object3D; clips: AnimationClip[]; missing: string[]; front: 1 | -1; tris: number }

/** Почему модель не показалась. */
export type Fault = 'bad' | 'empty' | 'packed' | 'gone';
export class ModelError extends Error {
  constructor(readonly fault: Fault, detail = '') { super(detail || fault); }
}
