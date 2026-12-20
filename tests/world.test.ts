import { readFileSync } from 'node:fs';
import { AnimationMixer, Group, Mesh, MeshStandardMaterial, Texture, Vector3, type BufferGeometry } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { build } from '../src/core/tree';
import type { Entry } from '../src/core/types';
import { boxUv, buildBlockbench, ring, type Project } from '../src/model/bbmodel';
import { finder } from '../src/model/load';
import { mapOf, MtlMaterials, readMtl } from '../src/model/mtl';

const saved: [string, unknown][] = [];
let disk: unknown[] = [];
const api = {
  cards: async () => structuredClone(disk),
  cardSave: async (path: string, data: unknown) => { saved.push([path, structuredClone(data)]); const c = (disk as { path: string; data: unknown }[]).find((x) => x.path === path); if (c) c.data = structuredClone(data); return c; },
  settingsSave: async () => {},
};
vi.mock('../src/core/api', () => ({ api, fileUrl: () => '' }));
const W = await import('../src/core/world');
await import('../src/core/store');
const { useSchemes } = await import('../src/core/schemes');
const { accepts, NO_PINS, shelf, slotFor } = await import('../src/core/pins');
const { ASPECTS, DEFAULTS, readSettings } = await import('../src/core/settings');

const entry = (path: string, dir = false, time = 1): Entry => ({ path, dir, size: 1, time });
const card = (path: string, data: Partial<(typeof W)['NO_DATA']> = {}) => ({ path, name: path.split('/').pop()!, data: { ...W.NO_DATA, ...data }, brief: '', skins: [] as string[] });
const KNIGHT = 'Мир/Персонажи/Рыцарь';

beforeEach(async () => { vi.useFakeTimers(); saved.length = 0; disk = [card(KNIGHT), card('Мир/Магия/Пламя', { aspect: 'Огонь' })]; W.forgetCards(); await W.loadCards(); });

describe('карточки', () => {
  it('вид и цвет берутся из записи, раздела и аспекта', () => {
    const [flame, knight] = [W.cardAt('Мир/Магия/Пламя')!, W.cardAt(KNIGHT)!];
    expect([W.viewOf(knight, DEFAULTS), W.viewOf(flame, DEFAULTS), W.viewOf(card('Мир/Фракции/Север'), DEFAULTS), W.viewOf(card(KNIGHT, { view: 'panorama' }), DEFAULTS), W.viewOf(card(KNIGHT, { view: 'новый' }), DEFAULTS)]).toEqual(['portrait', 'circle', 'tooltip', 'panorama', 'portrait']);
    expect([W.colourOf(knight, ASPECTS), W.colourOf(flame, ASPECTS), W.colourOf(card(KNIGHT, { aspect: 'Огонь', color: '#112233' }), ASPECTS), W.colourOf(card(KNIGHT, { aspect: 'Неизвестный' }), ASPECTS)]).toEqual([W.PLAIN, '#FF8552', '#112233', W.PLAIN]);
    expect(W.sections([entry('Мир', true), entry('Мир/Фракции', true), entry('Мир/Магия', true), entry('Мир/Фракции/Север', true)])).toEqual(['Персонажи', 'Предметы', 'Магия', 'Локации', 'Фракции']);
  });
  it('один облик в нескольких форматах, чужая модель и пропавший файл', () => {
    const files = ['Модели/сосуд/сосуд.obj', 'Модели/сосуд/сосуд.mtl', 'Модели/сосуд/сосуд.glb', 'Модели/берсерк.bbmodel', 'сцена.blend'].map((f) => entry(`${KNIGHT}/${f}`)).concat(entry('Мир/щит.fbx'));
    const forms = W.formsOf(card(KNIGHT, { forms: [{ path: 'Мир/щит.fbx', name: 'Щит' }, { path: `${KNIGHT}/Модели/сосуд/сосуд.obj`, name: 'Сосуд' }, { path: 'Мир/нет.glb', name: '' }] }), files, 'obj');
    expect(forms.map((f) => [f.name, f.path, f.files.length, f.missing])).toEqual([
      ['Щит', 'Мир/щит.fbx', 1, false], ['Сосуд', `${KNIGHT}/Модели/сосуд/сосуд.obj`, 2, false], ['нет', 'Мир/нет.glb', 0, true], ['берсерк', `${KNIGHT}/Модели/берсерк.bbmodel`, 1, false],
    ]);
    expect(W.formsOf(card(KNIGHT, { format: 'glb' }), files, 'obj')[0]!.path).toMatch(/сосуд\.glb$/);
    // Записан OBJ, а в папке остался только GLB: облик тот же.
    expect(W.formsOf(card(KNIGHT, { forms: [{ path: `${KNIGHT}/Модели/сосуд/сосуд.obj`, name: 'Сосуд' }] }), files.filter((e) => !e.path.endsWith('.obj')), 'obj')[0]).toMatchObject({ name: 'Сосуд', missing: false, path: `${KNIGHT}/Модели/сосуд/сосуд.glb` });
  });
  it('правка сразу видна, пишется один раз, отменяется и возвращается', async () => {
    W.patchCard(KNIGHT, { color: '#000001' }, 'color');
    W.patchCard(KNIGHT, { color: '#000002' }, 'color');
    W.patchCard(KNIGHT, { tags: ['Сосуд'] });
    expect(W.patchCard(KNIGHT, { tags: ['Сосуд'] }), 'то же самое шагом не считается').toBe(false);
    expect(W.cardAt(KNIGHT)!.data).toMatchObject({ color: '#000002', tags: ['Сосуд'] });
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(300);
    expect(saved.map(([p]) => p)).toEqual([KNIGHT]);
    await W.stepCard(KNIGHT, true);
    await W.stepCard(KNIGHT, true);
    expect(W.cardAt(KNIGHT)!.data.color, 'два сдвига ползунка — один шаг').toBe('');
    await W.stepCard(KNIGHT, true);
    await W.stepCard(KNIGHT, false);
    expect(W.cardAt(KNIGHT)!.data).toMatchObject({ color: '#000002', tags: [] });
    await W.flushCards();
    expect((saved.at(-1)![1] as { color: string }).color).toBe('#000002');
  });
  it('чтение диска не затирает несохранённую правку', async () => {
    W.patchCard(KNIGHT, { aspect: 'Тьма' });
    await W.loadCards();
    expect(W.cardAt(KNIGHT)!.data.aspect).toBe('Тьма');
    await vi.advanceTimersByTimeAsync(300);
    disk = [card(KNIGHT, { aspect: 'Свет' })];
    await W.loadCards();
    expect(W.useWorld.getState().all.map((c) => c.data.aspect), 'а чужая правка после записи видна').toEqual(['Свет']);
  });
  it('переезд папки: карточка, её модели и прошлые шаги по новым путям', async () => {
    W.patchCard(KNIGHT, { forms: [{ path: `${KNIGHT}/меч.glb`, name: '' }], pins: { ...NO_PINS, refs: [`${KNIGHT}/а.png`, 'Референсы/б.png'] } });
    W.patchCard(KNIGHT, { tags: ['x'] });
    await W.flushCards();
    const to = 'Мир/Персонажи/Леонид';
    W.movedCards([{ from: KNIGHT, to }], (p) => (p === KNIGHT || p.startsWith(`${KNIGHT}/`) ? to + p.slice(KNIGHT.length) : p));
    await W.stepCard(to, true);
    expect(W.cardAt(to)!.data).toMatchObject({ tags: [], forms: [{ path: `${to}/меч.glb` }], pins: { refs: [`${to}/а.png`, 'Референсы/б.png'] } });
  });
  it('сцены карточки идут по порядку, перенесённая в Проводнике находится по имени', () => {
    const node = (id: string, cards: string[]) => ({ id, path: `Схемы/С/О/${id}`, parent: null, name: id, note: '', brief: '', pins: { ...NO_PINS, cards } });
    const nodes = [node('б', [KNIGHT]), node('а', ['Мир/Старое/Рыцарь']), node('в', ['Мир/Магия/Пламя'])];
    const place = (id: string, num: string) => ({ name: id, num, main: true, scheme: 'Схемы/С/О', id });
    useSchemes.setState({ all: [{ path: 'Схемы/С/О', layout: { version: 1, order: [], at: {}, links: [] }, nodes }], places: new Map([['Схемы/С/О/б', place('б', '10')], ['Схемы/С/О/а', place('а', '2')], ['Схемы/С/О/в', place('в', '3')]]) });
    expect(W.scenesOf(KNIGHT).map((x) => x.path)).toEqual(['Схемы/С/О/а', 'Схемы/С/О/б']);
    expect(W.findCard('Мир/Нет/Такой')).toBeUndefined();
  });
  it('карточку узнают по описанию, а текстуры модели не лезут в референсы', () => {
    const files = [`${KNIGHT}/карточка.md`, `${KNIGHT}/кожа.png`, `${KNIGHT}/эскиз.png`, `${KNIGHT}/бой.mp4`, `${KNIGHT}/крик.wav`];
    const entries = [entry('Мир', true), entry('Мир/Персонажи', true), entry(KNIGHT, true), ...files.map((f) => entry(f))];
    expect([slotFor(KNIGHT, files), accepts('cards', KNIGHT, files), accepts('boards', KNIGHT, files), slotFor('Мир/Персонажи', [])]).toEqual(['cards', true, false, null]);
    const s = shelf({ path: KNIGHT, pins: NO_PINS }, entries, build(entries), () => false, new Set(['кожа.png']));
    expect([s.refs, s.boards, s.sounds].map((l) => l.map((x) => x.path.split('/').pop()))).toEqual([['эскиз.png'], ['бой.mp4'], ['крик.wav']]);
  });
  it('аспекты в файле настроек, который правили руками', () => {
    expect(readSettings(null).aspects).toEqual(ASPECTS);
    expect(readSettings('{"aspects":[{"name":"Хаос","color":"#abcdef","x":1},{"name":"","color":"#000000"},{"name":"Хаос","color":"#111111"},{"name":"Лёд","color":"синий"},5]}').aspects).toEqual([{ name: 'Хаос', color: '#abcdef' }]);
    expect(readSettings('{"cardChar":"circle","modelFormat":"stl"}')).toMatchObject({ cardChar: 'circle', modelFormat: 'obj' });
  });
});

describe('материалы OBJ', () => {
  it('имя картинки с настройками и пробелами', () => {
    expect(mapOf('-s 2 2 1 -bm 0.5 textures\\тело рыцаря.png')).toEqual({ file: 'textures\\тело рыцаря.png', scale: [2, 2], offset: [0, 0], bump: 0.5 });
    expect(mapOf('C:\\Мои модели\\1 tex -s.png').file).toBe('C:\\Мои модели\\1 tex -s.png');
    expect(mapOf('-clamp on -imfchan r меч.png').file).toBe('меч.png');
  });
  it('шероховатость, металл и прозрачность из MTL от Blender', () => {
    const specs = readMtl('# Blender\nnewmtl Тело\nNs 22.5\nKa 1 1 1\nKd 0.5 0 0\nd 1.0\nillum 2\n\nnewmtl Меч\nNs 490\nKa 0.9 0.9 0.9\nillum 3\nmap_Kd меч.png\nKd 0 0 0\n\nnewmtl Плащ\nillum 2\nmap_Kd плащ.png\nmap_d плащ.png\nnewmtl Стекло\nd 0.4\n');
    const m = new MtlMaterials(specs, () => new Texture());
    const get = (n: string) => m.create(n) as MeshStandardMaterial;
    expect([get('Тело').roughness.toFixed(2), get('Тело').metalness, get('Тело').color.getHexString()]).toEqual(['0.85', 0, '800000']);
    expect([get('Меч').roughness.toFixed(2), get('Меч').metalness, get('Меч').color.getHexString(), !!get('Меч').map]).toEqual(['0.30', 0.9, 'ffffff', true]);
    expect([get('Плащ').alphaTest, get('Стекло').opacity, get('Стекло').transparent, get('Нет такого').color.getHexString()]).toEqual([0.5, 0.4, true, 'ffffff']);
    expect(get('Меч')).toBe(get('Меч'));
  });
  it('текстура находится по имени, ближняя важнее', () => {
    const find = finder('Мир/П/Р/Модели/р/р.obj', ['Мир/П/Р/Модели/м/тело.png', 'Мир/П/Р/Модели/р/textures/Тело.PNG', 'Мир/П/Р/меч.png']);
    expect([find('m:/C%3A%5Cx%5C%D1%82%D0%B5%D0%BB%D0%BE.png'), find('D:\\модели\\меч.png'), find('нет.png')]).toEqual(['Мир/П/Р/Модели/р/textures/Тело.PNG', 'Мир/П/Р/меч.png', null]);
  });
});

describe('проект Blockbench', () => {
  const uv = { north: { uv: [0, 0, 4, 4], texture: 0 }, up: { uv: [4, 0, 8, 4], texture: 0, rotation: 90 }, south: { uv: [0, 0, 1, 1], texture: null } };
  const project = (more: Partial<Project> = {}): Project => ({
    meta: { format_version: '5.0', model_format: 'free' }, resolution: { width: 16, height: 16 }, textures: [{ uuid: 't', name: 'а.png', width: 16, height: 16 }],
    elements: [{ uuid: 'c', type: 'cube', from: [0, 0, 0], to: [4, 8, 2], origin: [0, 0, 0], faces: uv }, { uuid: 'x', type: 'cube', from: [0, 0, 0], to: [9, 9, 9], visibility: false }, { uuid: 'l', type: 'locator' }],
    groups: [{ uuid: 'g', name: 'arm', origin: [0, 8, 0], rotation: [0, 0, 90] }], outliner: [{ uuid: 'g', children: ['c', 'x', 'l'] }], ...more,
  });
  const meshes = (root: { traverse(f: (o: unknown) => void): void }) => { const out: Mesh[] = []; root.traverse((o) => { if (o instanceof Mesh) out.push(o); }); return out; };

  it('кость поворачивает куб вокруг своей точки, прозрачные грани пропускаются', () => {
    const { root } = buildBlockbench(project(), () => new Texture());
    root.updateMatrixWorld(true);
    const [m] = meshes(root);
    const g = m!.geometry as BufferGeometry;
    expect([meshes(root).length, g.attributes.position!.count, g.index!.count]).toEqual([1, 8, 12]);
    const p = new Vector3().fromBufferAttribute(g.attributes.position!, 4).applyMatrix4(m!.matrixWorld);
    // Верхний правый угол северной грани (4, 8, 0) вокруг (0, 8, 0) на 90° встаёт в (0, 12, 0).
    expect(p.toArray().map((v) => Math.round(v * 1000) / 1000 + 0)).toEqual([0, 12, 0]);
    const u = g.attributes.uv!;
    const at = (i: number) => [u.getX(i) * 16, 16 - u.getY(i) * 16].map((v) => Math.round(v * 100) / 100);
    expect([0, 1, 2, 3].map(at), 'верхняя грань повёрнута на 90°').toEqual([[4, 4], [4, 0], [8, 4], [8, 0]]);
    expect([4, 5, 6, 7].map(at)).toEqual([[0, 0], [4, 0], [0, 4], [4, 4]]);
  });
  it('развёртка коробкой и зеркало', () => {
    const e = { uuid: 'c', from: [0, 0, 0] as [number, number, number], to: [8, 12, 4] as [number, number, number], uv_offset: [16, 16] as [number, number] };
    expect(boxUv(e)).toMatchObject({ north: [20, 20, 28, 32], south: [32, 20, 40, 32], east: [16, 20, 20, 32], west: [28, 20, 32, 32], up: [28, 20, 20, 16], down: [36, 16, 28, 20] });
    expect(boxUv({ ...e, mirror_uv: true })).toMatchObject({ north: [28, 20, 20, 32], east: [32, 20, 28, 32], west: [20, 20, 16, 32] });
  });
  it('четырёхугольник без самопересечения', () => {
    const v = (x: number, y: number) => new Vector3(x, y, 0);
    expect(ring([v(0, 0), v(1, 0), v(1, 1), v(0, 1)])).toEqual([0, 1, 2, 3]);
    expect(ring([v(0, 0), v(1, 0), v(0, 1), v(1, 1)])).toEqual([0, 1, 3, 2]);
    expect(ring([v(0, 0), v(1, 1), v(1, 0), v(0, 1)])).toEqual([0, 2, 1, 3]);
  });
  it('анимация: плавные ключи, ступеньки и старые файлы с обратными осями', () => {
    const key = (time: number, x: number | string, more = {}) => ({ channel: 'rotation', time, data_points: [{ x, y: 0, z: 0 }], interpolation: 'linear', ...more });
    const anims = (keys: unknown[]) => [{ name: 'взмах', loop: 'loop', length: 1, animators: { g: { name: 'arm', keyframes: keys } } }] as Project['animations'];
    const angle = (p: Project, t: number) => {
      const { root, clips, math } = buildBlockbench({ ...p, groups: [{ uuid: 'g', name: 'arm', origin: [0, 0, 0], rotation: [0, 0, 0] }] }, () => null);
      const mixer = new AnimationMixer(root);
      mixer.clipAction(clips[0]!).play();
      mixer.setTime(t);
      return [Math.round(((root.children[0] as Group).rotation.x * 180) / Math.PI), math];
    };
    expect(angle(project({ animations: anims([key(0, 0), key(1, 90)]) }), 0.5)).toEqual([45, false]);
    expect(angle(project({ meta: { format_version: '4.10' }, animations: anims([key(0, 0), key(1, '90')]) }), 0.5)).toEqual([-45, false]);
    expect(angle(project({ animations: anims([key(0, 10, { interpolation: 'step' }), key(0.8, 60)]) }), 0.5)).toEqual([10, false]);
    expect(angle(project({ animations: anims([key(0, 'math.sin(query.anim_time)'), key(1, 0)]) }), 0.5)).toEqual([0, true]);
  });
  it('не проект Blockbench', () => { expect(() => buildBlockbench({} as Project, () => null)).toThrow(); });
});

it('новая библиотека моделей не попадает в основной файл программы', () => {
  for (const f of ['src/App.tsx', 'src/parts/Model.tsx', 'src/parts/Card.tsx', 'src/core/world.ts']) expect(readFileSync(f, 'utf8')).not.toMatch(/from 'three|^import \{[^}]*\} from '\.\.?\/model/m);
});
