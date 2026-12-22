import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { GNode, Layout, Scheme } from './graph';
import type { Pins } from './pins';
import type { Card, CardData } from './world';
import type { Change, Copy, DataFile, Hit, Link, Listing, Moved, Project, Source, TextDoc, Trashed } from './types';

export type DataKind = 'langs' | 'themes';

/** Все обращения к ядру на Rust в одном месте. */
export const api = {
  open: (path: string) => invoke<Project>('project_open', { path }),
  create: (parent: string, name: string) => invoke<Project>('project_create', { parent, name }),
  fill: () => invoke<void>('project_fill'),
  close: () => invoke<void>('project_close'),
  list: (hidden: boolean) => invoke<Listing>('project_list', { hidden }),
  watch: (on: boolean) => invoke<void>('project_watch', { on }),

  read: (path: string) => invoke<TextDoc>('text_read', { path }),
  write: (path: string, text: string, expected: string | null) => invoke<string>('text_write', { path, text, expected }),

  make: (dir: string, name: string, folder: boolean) => invoke<string>('file_create', { dir, name, folder }),
  rename: (path: string, name: string) => invoke<string>('file_rename', { path, name }),
  move: (paths: string[], dir: string) => invoke<Moved[]>('file_move', { paths, dir }),
  duplicate: (path: string) => invoke<string>('file_duplicate', { path }),
  import: (sources: string[], dir: string, mode: 'copy' | 'move') => invoke<string[]>('file_import', { sources, dir, mode }),
  look: (sources: string[]) => invoke<Source[]>('source_look', { sources }),
  adopt: (source: string, dir: string, mode: 'copy' | 'move') => invoke<string>('file_adopt', { source, dir, mode }),
  put: (dir: string, name: string, bytes: Uint8Array) => invoke<string>('file_put', bytes, { headers: { 'x-dir': encodeURIComponent(dir), 'x-name': encodeURIComponent(name) } }),
  reveal: (path: string) => invoke<void>('file_reveal', { path }),
  launch: (path: string) => invoke<void>('file_launch', { path }),

  trash: (paths: string[]) => invoke<Trashed[]>('trash_put', { paths }),
  trashList: () => invoke<Trashed[]>('trash_list'),
  trashRestore: (ids: string[]) => invoke<string[]>('trash_restore', { ids }),
  trashPurge: (days: number | null) => invoke<number>('trash_purge', { days }),

  copyDaily: (keep: number) => invoke<string | null>('copy_daily', { keep }),
  copyMake: (keep: number) => invoke<string | null>('copy_make', { keep }),
  copyList: () => invoke<Copy[]>('copy_list'),
  copyChanges: (id: string) => invoke<Change[]>('copy_changes', { id }),
  copyRead: (id: string, path: string) => invoke<string>('copy_read', { id, path }),
  copyRestore: (id: string, only: string[] | null, keep: number) => invoke<string[]>('copy_restore', { id, only, keep }),

  schemes: () => invoke<Scheme[]>('scheme_all'),
  schemeCreate: (series: string, name: string) => invoke<string>('scheme_create', { series, name }),
  schemeCopy: (path: string, name: string) => invoke<string>('scheme_copy', { path, name }),
  schemeSave: (path: string, layout: Layout) => invoke<void>('scheme_save', { path, layout }),
  nodeCreate: (dir: string, title: string) => invoke<GNode>('node_create', { dir, title }),
  nodeEdit: (path: string, title: string, note: string) => invoke<GNode>('node_edit', { path, title, note }),
  nodeMove: (from: string, dir: string, name: string | null) => invoke<Moved>('node_move', { from, dir, name }),

  nodePins: (path: string, pins: Pins) => invoke<GNode>('node_pins', { path, pins }),

  cards: () => invoke<Card[]>('card_all'),
  cardCreate: (section: string, title: string, view: string) => invoke<Card>('card_create', { section, title, view }),
  cardMake: (path: string, view: string) => invoke<Card>('card_make', { path, view }),
  cardSave: (path: string, data: CardData) => invoke<Card>('card_save', { path, data }),
  cardRename: (path: string, title: string) => invoke<Card>('card_rename', { path, title }),
  cardModel: (card: string, source: string, mode: 'copy' | 'move', replace: boolean) => invoke<string>('card_model', { card, source, mode, replace }),

  search: (query: string) => invoke<Hit[]>('search_text', { query }),
  links: () => invoke<Link[]>('link_all'),

  stateLoad: () => invoke<string | null>('state_load'),
  stateSave: (text: string) => invoke<void>('state_save', { text }),
  settingsLoad: () => invoke<string | null>('settings_load'),
  settingsSave: (text: string) => invoke<void>('settings_save', { text }),

  dataList: (kind: DataKind) => invoke<DataFile[]>('data_list', { kind }),
  dataAdd: (kind: DataKind, name: string, text: string) => invoke<string>('data_add', { kind, name, text }),
  dataAddFile: (kind: DataKind, from: string) => invoke<string>('data_add_file', { kind, from }),
  dataRemove: (kind: DataKind, name: string) => invoke<void>('data_remove', { kind, name }),
  dataReveal: (kind: DataKind) => invoke<void>('data_reveal', { kind }),
};

/** Адрес файла проекта для показа в окне. */
export function fileUrl(project: string, path: string, time = 0): string {
  const sep = project.includes('\\') ? '\\' : '/';
  const full = project.replace(/[\\/]+$/, '') + sep + path.split('/').join(sep);
  return `${convertFileSrc(full)}?v=${time}`;
}
