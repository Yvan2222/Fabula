import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { create } from 'zustand';
import { docs } from './docs';
import { tr } from './i18n';
import { setting } from './settings';
import { toast } from './store';

/*
 * Обновления. Каждая новая версия лежит в Releases на GitHub вместе с подписью.
 * Программа сверяет подпись с ключом, вшитым в неё саму, поэтому чужой файл под видом обновления не встанет.
 */

export type Phase = 'idle' | 'checking' | 'none' | 'ready' | 'loading' | 'failed';
interface UpdateState { phase: Phase; version: string; got: number; total: number }
export const useUpdate = create<UpdateState>(() => ({ phase: 'idle', version: '', got: 0, total: 0 }));

let found: Update | null = null;

/** Спросить GitHub, нет ли версии новее. Без сети и без выпусков молчит, если человек не просил проверить сам. */
export async function checkUpdate(asked = false): Promise<void> {
  const st = useUpdate.getState().phase;
  if (st === 'checking' || st === 'loading') return;
  useUpdate.setState({ phase: 'checking' });
  try {
    found = await check();
  } catch (e) {
    found = null;
    // Выпуска с описанием обновления ещё нет: это не ошибка сети, просто новее ничего не выложено.
    const none = /release json|404/i.test(String(e));
    useUpdate.setState({ phase: none ? 'none' : asked ? 'failed' : 'idle' });
    return;
  }
  if (!found) return void useUpdate.setState({ phase: 'none' });
  useUpdate.setState({ phase: 'ready', version: found.version });
  const t = tr();
  toast(t('update.found', { v: found.version }), { key: 'update', stay: true, action: { name: t('update.install'), run: () => void installUpdate() } });
}

/** Скачать, поставить и перезапустить. Открытые тексты сначала сохраняются. */
export async function installUpdate(): Promise<void> {
  if (!found || useUpdate.getState().phase === 'loading') return;
  const t = tr();
  await docs.flush().catch(() => {});
  useUpdate.setState({ phase: 'loading', got: 0, total: 0 });
  toast(t('update.loading', { v: found.version }), { key: 'update', stay: true });
  try {
    await found.downloadAndInstall((e) => {
      if (e.event === 'Started') useUpdate.setState({ total: e.data.contentLength ?? 0 });
      if (e.event === 'Progress') useUpdate.setState((s) => ({ got: s.got + e.data.chunkLength }));
    });
    await relaunch();
  } catch {
    useUpdate.setState({ phase: 'failed' });
    toast(t('update.failed'), { key: 'update', bad: true });
  }
}

/** Проверка при запуске: чуть позже, чтобы не мешать открытию проекта. */
export function watchUpdates(): void {
  if (setting().updates) setTimeout(() => void checkUpdate(), 6000);
}
