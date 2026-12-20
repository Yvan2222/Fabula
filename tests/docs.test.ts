import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Диск в памяти с теми же правилами, что у ядра. */
const disk = new Map<string, string>();
const hash = (s: string) => `h:${s}`;
let broken = '';
vi.mock('../src/core/api', () => ({
  api: {
    read: async (path: string) => {
      const text = disk.get(path);
      if (text === undefined) throw { code: 'missing', detail: path };
      return { text, hash: hash(text), encoding: 'UTF-8', time: 0 };
    },
    write: vi.fn(async (path: string, text: string, expected: string | null) => {
      if (broken) throw { code: broken, detail: '' };
      const now = disk.get(path);
      if (expected !== null && now === undefined) throw { code: 'missing', detail: path };
      if (expected !== null && hash(now!) !== expected) throw { code: 'conflict', detail: path };
      disk.set(path, text);
      return hash(text);
    }),
    settingsSave: async () => {},
  },
}));

const { api } = await import('../src/core/api');
const { docs, useDocs, countWords } = await import('../src/core/docs');
const { useSettings } = await import('../src/core/settings');
const { follow } = await import('../src/core/tree');
const { Text } = await import('@codemirror/state');
type Doc = Awaited<ReturnType<typeof docs.open>>;

const type = (d: Doc, insert: string) => docs.edited(d, d.state.update({ changes: { from: d.state.doc.length, insert } }).state, false);
const text = (d: Doc) => d.state.doc.toString();

beforeEach(() => {
  vi.useFakeTimers();
  docs.drop('');
  disk.clear();
  disk.set('a.md', 'раз');
  broken = '';
  vi.mocked(api.write).mockClear();
  useSettings.getState().set({ save: 'now' });
});

describe('автосохранение', () => {
  it('«сразу» ждёт паузу в печати и пишет один раз', async () => {
    const d = await docs.open('a.md');
    type(d, ' два');
    await vi.advanceTimersByTimeAsync(300);
    type(d, ' три');
    expect(useDocs.getState().info['a.md']!.dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(disk.get('a.md')).toBe('раз два три');
    expect(api.write).toHaveBeenCalledTimes(1);
    expect(useDocs.getState().info['a.md']!.dirty).toBe(false);
  });
  it('«раз в 10 секунд» пишет и во время непрерывной печати', async () => {
    useSettings.getState().set({ save: 'sec' });
    const d = await docs.open('a.md');
    for (let i = 0; i < 12; i++) { type(d, '.'); await vi.advanceTimersByTimeAsync(1000); }
    expect(disk.get('a.md')!.length).toBeGreaterThan(3);
  });
  it('правка во время записи не теряется', async () => {
    const d = await docs.open('a.md');
    type(d, ' два');
    vi.mocked(api.write).mockImplementationOnce(async (path, body) => {
      type(d, ' три');
      disk.set(path, body);
      return hash(body);
    });
    await docs.save(d);
    expect(disk.get('a.md')).toBe('раз два');
    expect(docs.dirty(d)).toBe(true);
    await vi.advanceTimersByTimeAsync(600);
    expect(disk.get('a.md')).toBe('раз два три');
  });
  it('файл занят: пробует снова сам', async () => {
    const d = await docs.open('a.md');
    broken = 'busy';
    type(d, '!');
    await vi.advanceTimersByTimeAsync(600);
    expect(d.problem).toEqual({ kind: 'failed', code: 'busy' });
    expect((await docs.flush()).length).toBe(1);
    broken = '';
    await vi.advanceTimersByTimeAsync(5100);
    expect(disk.get('a.md')).toBe('раз!');
    expect(d.problem).toBeNull();
  });
});

describe('чужие правки', () => {
  it('без своих правок текст просто обновляется', async () => {
    const d = await docs.open('a.md');
    disk.set('a.md', 'раз, снаружи');
    await docs.recheck(['a.md']);
    expect([text(d), docs.dirty(d), d.problem]).toEqual(['раз, снаружи', false, null]);
    expect(api.write).not.toHaveBeenCalled();
  });
  it('со своими правками спрашивает и ничего не затирает', async () => {
    const d = await docs.open('a.md');
    type(d, ' моё');
    disk.set('a.md', 'чужое');
    await docs.recheck([]);
    expect(d.problem).toEqual({ kind: 'conflict' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect([disk.get('a.md'), text(d)]).toEqual(['чужое', 'раз моё']);
    await docs.save(d, true);
    expect([disk.get('a.md'), d.problem]).toEqual(['раз моё', null]);
  });
  it('даже без слежения запись замечает чужую правку', async () => {
    const d = await docs.open('a.md');
    disk.set('a.md', 'чужое');
    type(d, ' моё');
    await vi.advanceTimersByTimeAsync(600);
    expect([disk.get('a.md'), d.problem]).toEqual(['чужое', { kind: 'conflict' }]);
    await docs.takeDisk(d);
    expect([text(d), d.problem, docs.dirty(d)]).toEqual(['чужое', null, false]);
  });
  it('файл удалили снаружи: текст остаётся, его можно сохранить заново', async () => {
    const d = await docs.open('a.md');
    disk.delete('a.md');
    await docs.recheck(['a.md']);
    expect([d.problem, text(d)]).toEqual([{ kind: 'missing' }, 'раз']);
    await docs.save(d, true);
    expect([disk.get('a.md'), d.problem]).toEqual(['раз', null]);
  });
  it('своя запись не выглядит чужой', async () => {
    const d = await docs.open('a.md');
    type(d, '!');
    await docs.save(d);
    await docs.recheck(['a.md']);
    expect(d.problem).toBeNull();
  });
});

describe('переносы', () => {
  it('переименование папки ведёт за собой открытый файл и его автосохранение', async () => {
    disk.set('Мир/б.md', 'x');
    const d = await docs.open('Мир/б.md');
    type(d, '1');
    disk.set('Свет/б.md', disk.get('Мир/б.md')!);
    disk.delete('Мир/б.md');
    docs.moved([{ from: 'Мир', to: 'Свет' }], follow);
    await vi.advanceTimersByTimeAsync(600);
    expect([d.path, disk.get('Свет/б.md'), disk.has('Мир/б.md')]).toEqual(['Свет/б.md', 'x1', false]);
    expect(Object.keys(useDocs.getState().info)).toEqual(['Свет/б.md']);
  });
  it('дважды открытый файл остаётся одним', async () => {
    const [a, b] = await Promise.all([docs.open('a.md'), docs.open('a.md')]);
    expect(a).toBe(b);
  });
  it('слова считаются по-человечески', () => {
    expect(countWords(Text.of(['Что-то, где-то — 12 раз.', '', '# Ещё'])).words).toBe(5);
  });
});
