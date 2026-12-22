import { documentDir, homeDir, join } from '@tauri-apps/api/path';
import { api } from './api';
import { NO_PINS, type Pins } from './pins';
import { wav } from './record';
import { openOrCreate, refresh, useApp } from './store';

/*
 * Учебный проект для обучения: небольшая серия про спор чародеев.
 * Картинки, кадры раскадровки, звуки и модель рисуются здесь же, поэтому ничего не нужно скачивать.
 * Файлы, которые уже есть, не трогаем: человек мог их поменять.
 */

export const PLAN = 'Сценарий/Серия 1, план.md';
export const SAMPLE = 'Учебный проект';
export const SCHEME = 'Схемы/Серия 1/Основная линия';

const RATE = 22050;

/** Звук: тон с затуханием, по желанию с шумом удара в начале. */
export function tone(sec: number, notes: number[], opts: { hit?: number; fade?: number; vib?: number } = {}): Float32Array {
  const n = Math.round(sec * RATE);
  const out = new Float32Array(n);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const env = Math.min(1, t * 40) * Math.exp(-t * (opts.fade ?? 1.5));
    let v = 0;
    for (const f of notes) v += Math.sin(2 * Math.PI * f * t * (1 + (opts.vib ?? 0) * Math.sin(2 * Math.PI * 5 * t)));
    v /= Math.max(1, notes.length);
    if (opts.hit) {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      v += (seed / 2147483648 - 0.5) * opts.hit * Math.exp(-t * 18);
    }
    out[i] = v * env * 0.6;
  }
  return out;
}

/** Мелодия из нот подряд: каждая нота — частоты аккорда и длина. */
export function melody(parts: [number[], number][]): Float32Array[] {
  return parts.map(([notes, sec]) => tone(sec, notes, { fade: 0.9 }));
}

/** Простая модель посоха для карточки: древко из коробки и кристалл-октаэдр. */
export function staffModel(): { obj: string; mtl: string } {
  const v: string[] = [];
  const f: string[] = [];
  const box = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const b = v.length + 1;
    for (const [dx, dy, dz] of [[0, 0, 0], [w, 0, 0], [w, h, 0], [0, h, 0], [0, 0, d], [w, 0, d], [w, h, d], [0, h, d]] as const) v.push(`v ${x + dx} ${y + dy} ${z + dz}`);
    for (const q of [[1, 2, 3, 4], [5, 8, 7, 6], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 8, 4], [4, 8, 5, 1]]) f.push(`f ${q.map((i) => b + i - 1).join(' ')}`);
  };
  f.push('usemtl wood');
  box(-0.06, 0, -0.06, 0.12, 1.7, 0.12);
  box(-0.12, 1.55, -0.12, 0.24, 0.1, 0.24);
  const c = v.length + 1;
  for (const p of ['0 2.2 0', '0.18 1.95 0', '0 1.95 0.18', '-0.18 1.95 0', '0 1.95 -0.18', '0 1.7 0']) v.push(`v ${p}`);
  f.push('usemtl crystal');
  for (const [a, b, d] of [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4]] as const) f.push(`f ${c + a} ${c + b} ${c + d}`);
  return {
    obj: `# Посох манодрева\nmtllib посох.mtl\n${v.join('\n')}\n${f.join('\n')}\n`,
    mtl: 'newmtl wood\nKd 0.36 0.24 0.14\n\nnewmtl crystal\nKd 0.55 0.85 1.0\n',
  };
}

type Kind = 'temple' | 'valley' | 'forest' | 'chase';

/** Рисунок на холсте: те же сцены, что в дизайне обучения. */
function paint(kind: Kind, w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  const sx = w / 320, sy = h / 180;
  const rect = (c: string, x: number, y: number, rw: number, rh: number) => { g.fillStyle = c; g.fillRect(x * sx, y * sy, rw * sx, rh * sy); };
  const poly = (c: string, pts: number[]) => { g.fillStyle = c; g.beginPath(); for (let i = 0; i < pts.length; i += 2) g[i ? 'lineTo' : 'moveTo'](pts[i]! * sx, pts[i + 1]! * sy); g.closePath(); g.fill(); };
  const disc = (c: string, x: number, y: number, r: number) => { g.fillStyle = c; g.beginPath(); g.arc(x * sx, y * sy, r * sx, 0, Math.PI * 2); g.fill(); };
  if (kind === 'temple') {
    rect('#3b2466', 0, 0, 320, 180); rect('#1d1233', 0, 150, 320, 30);
    for (const x of [20, 82, 147, 212, 274]) { poly('#c58cff', [x - 8, 62, x + 34, 62, x + 13, 34]); rect('#1c1030', x, 62, 26, 88); }
    poly('#9fe3ff', [160, 96, 172, 120, 160, 144, 148, 120]);
  } else if (kind === 'valley') {
    rect('#6e2b2b', 0, 0, 320, 180); disc('#f2a46b', 230, 70, 26);
    poly('#4f1f1f', [0, 120, 80, 84, 150, 118, 220, 92, 320, 126, 320, 180, 0, 180]);
    poly('#331313', [0, 150, 100, 124, 200, 150, 320, 132, 320, 180, 0, 180]);
  } else if (kind === 'forest') {
    rect('#0f1a2d', 0, 0, 320, 180); rect('#0a1320', 0, 150, 320, 30); disc('#f3e6b0', 262, 34, 12);
    [16, 70, 128, 186, 240, 290].forEach((x, i) => poly('#1f3a44', [x - 24, 150, x + 24, 150, x, 70 + (i % 3) * 16]));
  } else {
    rect('#121c3a', 0, 0, 320, 180); disc('#f3e6b0', 258, 40, 15);
    poly('#0b1226', [0, 130, 60, 104, 120, 122, 190, 96, 250, 118, 320, 100, 320, 180, 0, 180]);
    figure(g, sx, sy, 96, 132, '#e9d6a0', 0.2);
    figure(g, sx, sy, 150, 134, '#b9a3ff', -0.2);
  }
  return cv;
}

/** Человечек с посохом: `swing` — угол посоха от 0 (поднят) до 1 (удар). */
function figure(g: CanvasRenderingContext2D, sx: number, sy: number, x: number, ground: number, ink: string, lean: number, swing = -1) {
  g.strokeStyle = ink;
  g.lineWidth = 3 * sx;
  g.lineCap = 'round';
  const line = (a: number, b: number, c: number, d: number) => { g.beginPath(); g.moveTo(a * sx, b * sy); g.lineTo(c * sx, d * sy); g.stroke(); };
  const hip = ground - 20, neck = hip - 20;
  line(x, hip, x - 8, ground); line(x, hip, x + 8, ground);
  line(x, hip, x + lean * 20, neck);
  g.beginPath(); g.arc((x + lean * 20) * sx, (neck - 7) * sy, 6 * sx, 0, Math.PI * 2); g.stroke();
  if (swing >= 0) {
    const a = -Math.PI / 2 + swing * 2.1;
    const hx = x + 12, hy = neck + 6;
    line(x + lean * 20, neck + 4, hx, hy);
    g.strokeStyle = '#8b5a2b';
    line(hx - Math.cos(a) * 10, hy - Math.sin(a) * 10, hx + Math.cos(a) * 46, hy + Math.sin(a) * 46);
  } else {
    line(x + lean * 20, neck + 4, x + 14, neck + 12);
  }
}

/** Кадр раскадровки «Удар посохом»: посох поднимается и бьёт в кристалл, на последних кадрах вспышка. */
function staffFrame(i: number, n: number, w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const g = cv.getContext('2d')!;
  const sx = w / 320, sy = h / 180;
  g.fillStyle = '#e9ecf2'; g.fillRect(0, 0, w, h);
  g.strokeStyle = '#2a2a2a'; g.lineWidth = 3 * sx;
  g.beginPath(); g.moveTo(0, 140 * sy); g.lineTo(w, 140 * sy); g.stroke();
  const t = i / (n - 1);
  const hit = t > 0.7;
  g.fillStyle = hit ? '#9fe3ff' : '#cfe6f5';
  g.beginPath(); g.moveTo(232 * sx, 100 * sy); g.lineTo(246 * sx, 120 * sy); g.lineTo(232 * sx, 140 * sy); g.lineTo(218 * sx, 120 * sy); g.closePath(); g.fill();
  if (hit) {
    g.strokeStyle = '#6aaee6'; g.lineWidth = 2 * sx;
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; g.beginPath(); g.moveTo((232 + Math.cos(a) * 18) * sx, (120 + Math.sin(a) * 18) * sy); g.lineTo((232 + Math.cos(a) * (28 + (t - 0.7) * 60)) * sx, (120 + Math.sin(a) * (28 + (t - 0.7) * 60)) * sy); g.stroke(); }
  }
  figure(g, sx, sy, 150 + t * 20, 140, '#2a2a2a', 0.1 + t * 0.2, Math.min(1, t * 1.3));
  return cv;
}

const png = (cv: HTMLCanvasElement) => new Promise<Uint8Array>((ok, bad) => cv.toBlob((b) => (b ? b.arrayBuffer().then((a) => ok(new Uint8Array(a)), bad) : bad(new Error('png'))), 'image/png'));
const text = (s: string) => new TextEncoder().encode(s);

/** Наполняет открытый учебный проект. Файлы, которые уже есть, остаются как есть. */
export async function fillSample(): Promise<void> {
  await refresh();
  const have = new Set(useApp.getState().entries.map((e) => e.path));
  const put = async (dir: string, name: string, bytes: () => Promise<Uint8Array> | Uint8Array) => { if (!have.has(`${dir}/${name}`)) await api.put(dir, name, await bytes()); };
  const write = async (path: string, body: string) => { if (!have.has(path)) await api.write(path, body, null); };
  const folder = async (dir: string, name: string) => { if (!have.has(dir ? `${dir}/${name}` : name)) await api.make(dir, name, true).catch(() => {}); };

  await put('Референсы', 'Храм кристалла.png', () => png(paint('temple', 960, 540)));
  await put('Референсы', 'Пепельная долина.png', () => png(paint('valley', 960, 540)));
  await put('Референсы', 'Ночной лес.png', () => png(paint('forest', 960, 540)));
  await folder('Раскадровки', 'Удар посохом');
  for (let i = 1; i <= 12; i++) await put('Раскадровки/Удар посохом', `кадр ${i}.png`, () => png(staffFrame(i - 1, 12, 640, 360)));
  await put('Раскадровки', 'Погоня.png', () => png(paint('chase', 960, 540)));

  await put('Аудио/Эффекты', 'Удар кристалла.wav', () => wav([tone(1.4, [520, 784], { hit: 1.2, fade: 2.4 })], RATE));
  await put('Аудио/Эффекты', 'Шаги по пеплу.wav', () => wav([0, 1, 2, 3].map(() => tone(0.45, [90], { hit: 0.8, fade: 9 })), RATE));
  await put('Аудио/Озвучка', 'Чародей света, дубль 1.wav', () => wav([tone(2.2, [330, 495], { fade: 0.8, vib: 0.01 })], RATE));
  await put('Аудио/Музыка', 'Тема совета.wav', () => wav(melody([[[220, 277, 330], 1.6], [[196, 247, 294], 1.6], [[175, 220, 262], 1.6], [[196, 247, 330], 2.4]]), RATE));

  await write('Реплики/Чародей света.md', 'Кристалл принадлежит дереву, а не нам. ^obuch1\n\nЕсли он треснет, погаснут все посохи. ^obuch2\n');
  await write('Реплики/Чародей тьмы.md', 'Тогда пусть дерево его и защищает. ^obuch3\n');
  await write('Реплики/Рыцарь.md', 'Отойди. ^obuch4\n');

  await refresh();
  const cards = useApp.getState().entries;
  const hasCard = (rel: string) => cards.some((e) => e.path === `Мир/${rel}`);
  const card = async (section: string, title: string, view: string, about: string, more: { aspect: string; tags: string[]; facts: [string, string][]; refs?: string[] }) => {
    if (hasCard(`${section}/${title}`)) return;
    const c = await api.cardCreate(`Мир/${section}`, title, view);
    await api.cardSave(c.path, { ...c.data, aspect: more.aspect, tags: more.tags, facts: more.facts, pins: { ...c.data.pins, refs: more.refs ?? [] } });
    await api.write(`${c.path}/карточка.md`, about, null).catch(() => {});
    return c.path;
  };
  await card('Персонажи', 'Рыцарь', 'portrait', 'Молчаливый страж чародеев. Говорит мало и только по делу.\n', { aspect: 'Тьма', tags: ['Персонаж'], facts: [['Оружие', 'Двуручный меч'], ['Родом', 'Пепельная долина']] });
  await card('Персонажи', 'Чародей света', 'portrait', 'Верховный чародей света. Верит, что кристалл принадлежит манодреву.\n', { aspect: 'Свет', tags: ['Персонаж'], facts: [['Посох', 'Из манодрева']] });
  const staff = await card('Предметы', 'Посох манодрева', 'tooltip', 'Ветвь, которая помнит свет.\n', { aspect: 'Природа', tags: ['Оружие'], facts: [['Заряд', 'Кристалл маны']], refs: ['Референсы/Храм кристалла.png'] });
  if (staff) {
    const m = staffModel();
    await api.put(staff, 'посох.mtl', text(m.mtl));
    await api.put(staff, 'посох.obj', text(m.obj));
  }
  await card('Магия', 'Вспышка тьмы', 'circle', 'Пламя гаснет, остаётся контур.\n', { aspect: 'Тьма', tags: ['Заклинание'], facts: [['Мана', '40'], ['Дальность', '12 шагов']] });
  await card('Локации', 'Пепельная долина', 'panorama', 'Серые холмы под низким небом.\n', { aspect: 'Земля', tags: ['Локация'], facts: [['Климат', 'Сухой пепел']], refs: ['Референсы/Пепельная долина.png'] });

  if (!have.has(`${SCHEME}/схема.json`)) {
    const scheme = await api.schemeCreate('Серия 1', 'Основная линия');
    const node = async (dir: string, title: string, note: string, script: string, pins: Partial<Pins> = {}) => {
      const n = await api.nodeCreate(dir, title);
      await api.nodeEdit(n.path, title, note);
      await api.write(`${n.path}/сценарий.md`, script, null);
      await api.nodePins(n.path, { ...NO_PINS, ...pins });
      return n;
    };
    const a = await node(scheme, 'Спор чародеев', 'Посохи упираются в кристалл.', 'Посохи упираются в кристалл. Чародей света говорит первым, тьма отвечает ударом. Рыцарь срывается с места.\n', {
      refs: ['Референсы/Храм кристалла.png', 'Референсы/Пепельная долина.png'],
      boards: [{ path: 'Раскадровки/Удар посохом', fps: 8 }],
      lines: ['Реплики/Чародей света.md#^obuch1', 'Реплики/Чародей тьмы.md#^obuch3'],
      sounds: ['Аудио/Эффекты/Удар кристалла.wav', 'Аудио/Озвучка/Чародей света, дубль 1.wav'],
      cards: ['Мир/Персонажи/Рыцарь', 'Мир/Предметы/Посох манодрева'],
    });
    const b = await node(scheme, 'Раскол кристалла', 'Свет гаснет.', 'Кристалл трескается, посохи гаснут один за другим.\n', { refs: ['Референсы/Ночной лес.png'] });
    const c = await node(scheme, 'Бегство в долину', 'Рыцарь уводит всех.', 'Рыцарь уводит чародеев в Пепельную долину.\n', { boards: [{ path: 'Раскадровки/Погоня.png', fps: null }], cards: ['Мир/Локации/Пепельная долина'] });
    const d = await node(a.path, 'Перемирие', 'Короткая пауза.', 'Чародеи опускают посохи, но ненадолго.\n', { lines: ['Реплики/Рыцарь.md#^obuch4'] });
    await api.schemeSave(scheme, { order: [a.id, b.id, c.id, d.id], at: {}, links: [[c.id, d.id]] });
  }

  await write(PLAN, [
    '# Серия 1',
    '',
    'Начало: [[Спор чародеев]] — чародеи спорят у кристалла, рядом молча стоит [[Рыцарь]].',
    '',
    'Место — ![[Храм кристалла.png]].',
    '',
    'Кадр: ![[Удар посохом]]. Свет гаснет, звучит ![[Удар кристалла.wav]].',
    '',
    'Дальше — [[Раскол кристалла]], а потом погоня: ![[Погоня.png]].',
    '',
  ].join('\n'));
  await refresh();
}

/** Учебный проект лежит в «Документы / Фабула». Открывает его, а при первом разе создаёт и наполняет. */
export async function openSample(): Promise<boolean> {
  const docsDir = await documentDir().catch(async () => join(await homeDir(), 'Documents'));
  const parent = await join(docsDir, 'Фабула');
  const path = await join(parent, SAMPLE);
  const now = useApp.getState().project;
  if (now?.path !== path && !(await openOrCreate(parent, SAMPLE, path))) return false;
  await fillSample();
  return true;
}
