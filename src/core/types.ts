export interface Entry { path: string; dir: boolean; size: number; time: number }
export interface Listing { entries: Entry[]; truncated: boolean }
export interface Project { path: string; name: string }
export interface TextDoc { text: string; hash: string; encoding: string; time: number }
export interface Source { path: string; dir: boolean; files: string[] }
export interface Moved { from: string; to: string }
export interface Trashed { id: string; path: string; dir: boolean; time: number }
export interface Copy { id: string; files: number; size: number }
export interface Change { path: string; state: 'changed' | 'deleted' }
export interface Hit { path: string; line: number; before: string; hit: string; after: string }
/** Ссылка `[[…]]` в файле `file`, строка с единицы. */
export interface Link { file: string; line: number; target: string; embed: boolean }
export interface DataFile { name: string; text: string }
export interface AppError { code: string; detail: string }

/** Ошибка ядра приходит объектом, всё остальное приводим к тому же виду. */
export function asError(e: unknown): AppError {
  if (e && typeof e === 'object' && 'code' in e) return e as AppError;
  return { code: 'io', detail: String(e) };
}
