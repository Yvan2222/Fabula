import type { Group } from '../core/find';
import type { Key } from '../core/i18n';
import type { IconName } from '../ui/Icon';

/** Как группы общего поиска выглядят в меню вставки, на круге и в палитре. */
export const GROUP_TITLE: Record<Group, Key> = {
  nodes: 'insert.nodes', cards: 'insert.cards', voice: 'insert.voice', music: 'insert.music', fx: 'insert.fx', notes: 'insert.notes', frames: 'insert.frames', pictures: 'insert.pictures',
};
export const GROUP_ICON: Record<Group, IconName> = {
  nodes: 'graph', cards: 'card', voice: 'talk', music: 'music', fx: 'wave', notes: 'mic', frames: 'film', pictures: 'img',
};
export const GROUP_TINT: Record<Group, string> = {
  nodes: 'var(--acc)', cards: 'var(--world)', voice: 'var(--aud)', music: 'var(--aud)', fx: 'var(--aud)', notes: 'var(--say)', frames: 'var(--brd)', pictures: 'var(--ref)',
};
/** Звуки, кадры и картинки вставляются как `![[…]]`, ноды и карточки — ссылкой `[[…]]`. */
export const embeds = (g: Group) => g !== 'nodes' && g !== 'cards';
