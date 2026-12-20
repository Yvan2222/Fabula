import { create } from 'zustand';
import { setting } from './settings';

/** Звук в программе играет один: новый останавливает прошлый. */
interface Player { path: string | null; playing: boolean; at: number; len: number; bad: string | null }
export const usePlayer = create<Player>(() => ({ path: null, playing: false, at: 0, len: 0, bad: null }));
const set = usePlayer.setState;

let el: HTMLAudioElement | null = null;
function audio(): HTMLAudioElement {
  if (el) return el;
  el = new Audio();
  const sync = () => set({ at: el!.currentTime, len: Number.isFinite(el!.duration) ? el!.duration : 0 });
  el.addEventListener('timeupdate', sync);
  el.addEventListener('loadedmetadata', sync);
  el.addEventListener('play', () => set({ playing: true }));
  el.addEventListener('pause', () => set({ playing: false }));
  el.addEventListener('ended', () => { el!.currentTime = 0; set({ playing: false, at: 0 }); });
  el.addEventListener('error', () => { if (el!.getAttribute('src')) set((s) => ({ playing: false, bad: s.path })); });
  return el;
}

/** Играет или ставит на паузу. */
export function playSound(path: string, url: string) {
  const a = audio();
  a.volume = setting().volume / 100;
  if (usePlayer.getState().path !== path) {
    a.src = url;
    set({ path, at: 0, len: 0, bad: null });
  } else if (!a.paused) return a.pause();
  a.play().catch(() => {});
}
export function seekSound(part: number) {
  if (el && Number.isFinite(el.duration)) { el.currentTime = part * el.duration; set({ at: el.currentTime }); }
}
export function stopSound() {
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
  set({ path: null, playing: false, at: 0, len: 0, bad: null });
}
export const setVolume = (v: number) => { if (el) el.volume = v / 100; };

/** «1:05». */
export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

/** Длина звука без проигрывания: читается только начало файла. Ответ запоминаем. */
const lengths = new Map<string, Promise<number | null>>();
export function lengthOf(url: string): Promise<number | null> {
  const have = lengths.get(url);
  if (have) return have;
  const job = new Promise<number | null>((done) => {
    const a = new Audio();
    const end = (v: number | null) => { a.removeAttribute('src'); done(v); };
    a.preload = 'metadata';
    a.onloadedmetadata = () => end(Number.isFinite(a.duration) ? a.duration : null);
    a.onerror = () => end(null);
    a.src = url;
  });
  lengths.set(url, job);
  return job;
}
