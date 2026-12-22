import { api } from './api';
import { NOTES_DIR } from './find';
import { refresh } from './store';

/*
 * Аудиозаметка с микрофона: черновой голос или заметка к сцене. Пишем в WAV, моно, 16 бит:
 * такой файл играет везде и открывается в любом звуковом редакторе.
 */

export interface Recording {
  /** Когда началась запись, для часов. */
  readonly started: number;
  /** Громкость последнего кусочка, от 0 до 1. */
  level(): number;
  /** Остановить и получить файл. */
  stop(): Promise<Uint8Array>;
  /** Остановить и выбросить. */
  cancel(): void;
}

/** Почему не вышло: нет разрешения, нет микрофона или что-то ещё. */
export type RecordFault = 'denied' | 'nomic' | 'failed';
export class RecordError extends Error {
  constructor(readonly fault: RecordFault, detail: string) { super(detail); }
}

export async function record(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw new RecordError('failed', 'getUserMedia');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (e) {
    const name = (e as DOMException)?.name ?? '';
    throw new RecordError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : name === 'NotFoundError' || name === 'OverconstrainedError' ? 'nomic' : 'failed', String(e));
  }
  const ctx = new AudioContext();
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessor устарел, но есть везде и не требует отдельного файла, как AudioWorklet.
  const tap = ctx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let peak = 0;
  tap.onaudioprocess = (e) => {
    const data = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
    let m = 0;
    for (let i = 0; i < data.length; i++) m = Math.max(m, Math.abs(data[i]!));
    peak = m;
  };
  source.connect(tap);
  // Без выхода обработчик не зовётся; в динамики ничего не идёт, выходной буфер пустой.
  tap.connect(ctx.destination);
  let done = false;
  const end = () => {
    if (done) return;
    done = true;
    tap.onaudioprocess = null;
    tap.disconnect();
    source.disconnect();
    for (const t of stream.getTracks()) t.stop();
    void ctx.close();
  };
  return {
    started: Date.now(),
    level: () => peak,
    cancel: end,
    stop: async () => { const rate = ctx.sampleRate; end(); return wav(chunks, rate); },
  };
}

/** Склеивает кусочки в WAV: 16 бит, моно. */
export function wav(chunks: Float32Array[], rate: number): Uint8Array {
  const count = chunks.reduce((n, c) => n + c.length, 0);
  const out = new DataView(new ArrayBuffer(44 + count * 2));
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out.setUint8(at + i, s.charCodeAt(i)); };
  text(0, 'RIFF');
  out.setUint32(4, 36 + count * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, 1, true);
  out.setUint32(24, rate, true);
  out.setUint32(28, rate * 2, true);
  out.setUint16(32, 2, true);
  out.setUint16(34, 16, true);
  text(36, 'data');
  out.setUint32(40, count * 2, true);
  let at = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++, at += 2) {
      const v = Math.max(-1, Math.min(1, c[i]!));
      out.setInt16(at, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
  }
  return new Uint8Array(out.buffer);
}

/** Кладёт заметку в «Аудио/Заметки» и ждёт, пока программа увидит файл: на него сразу ставят ссылку. */
/** Имя заметки начинается со дня и времени записи: так две заметки одной сцены не выглядят одинаково даже в узком списке. */
export function noteName(title: string, now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const when = `${two(now.getDate())}.${two(now.getMonth() + 1)}, ${two(now.getHours())}.${two(now.getMinutes())}`;
  const about = title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  return `Заметка ${when}${about ? ` — ${about}` : ''}.wav`;
}

export async function keepNote(bytes: Uint8Array, title: string): Promise<string> {
  const path = await api.put(NOTES_DIR, noteName(title), bytes);
  await refresh();
  return path;
}
