// Запускает готовую программу в настоящей Windows и проходит главное: открыть проект, написать, сохранить, показать картинку и звук.
// Подключается к окну через отладочный порт WebView2, ничего ставить не нужно.
// Запуск: node tests/smoke.mjs <путь к fabula.exe> <папка для снимков>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const [exe, out] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const root = join(mkdtempSync(join(tmpdir(), 'fab-')), 'Мой сериал');
for (const d of ['Сценарий', 'Референсы', 'Аудио/Эффекты']) mkdirSync(join(root, d), { recursive: true });
const plan = join(root, 'Сценарий', 'Серия 1, план.md');
writeFileSync(plan, '## Завязка\r\n\r\nНачинаем **в тишине**.\r\n\r\n- [ ] Записать голос\r\n\r\n---\r\n\r\nКонец');
writeFileSync(join(root, 'Референсы', 'точка #1.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4XmPcPuc/AwMDEwMDg7VmLAAdGgMXx6Hc4wAAAABJRU5ErkJggg==', 'base64'));
const rate = 22050, pcm = Buffer.alloc(rate * 2);
for (let i = 0; i < rate; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin(i * 0.12)), i * 2);
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(pcm.length, 40);
writeFileSync(join(root, 'Аудио', 'Эффекты', 'Удар кристалла.wav'), Buffer.concat([head, pcm]));

const cfg = join(process.env.APPDATA, 'com.yvan2222.fabula');
mkdirSync(cfg, { recursive: true });
writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ recent: [{ path: root, name: 'Мой сериал' }], reopen: true }));

const PORT = 9333;
const app = spawn(exe, [], { stdio: 'inherit', env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` } });
let ended = null;
app.on('error', (e) => { ended = String(e); });
app.on('exit', (c) => { ended ??= `программа закрылась сама, код ${c}`; });

async function connect() {
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(300)) {
    if (ended) throw new Error(ended);
    const list = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => []);
    const page = list.find((p) => p.type === 'page' && p.url.includes('localhost'));
    if (!page) continue;
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((ok, bad) => { ws.onopen = ok; ws.onerror = bad; });
    const wait = new Map();
    let n = 0;
    ws.onmessage = (m) => {
      const { id, result, error } = JSON.parse(m.data);
      const w = wait.get(id);
      if (!w) return;
      wait.delete(id);
      if (error) w[1](new Error(error.message));
      else w[0](result);
    };
    return (method, params = {}) => new Promise((ok, bad) => { wait.set(++n, [ok, bad]); ws.send(JSON.stringify({ id: n, method, params })); });
  }
  throw new Error('окно не ответило за минуту');
}
let send;
const js = async (body, ...args) => {
  const r = await send('Runtime.evaluate', { expression: `(function(){${body}}).apply(null,${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
const until = async (what, f, ms = 10_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await f()) return console.log('  ok', what);
  await shot('fail').catch(() => {});
  throw new Error(`не дождались: ${what}`);
};
const row = 'const r=[...document.querySelectorAll(".row")].find(e=>e.dataset.path===arguments[0]);';
const click = async (path) => { await until(path, () => js(`${row} return !!r`, path)); await js(`${row} r.click()`, path); await sleep(400); };
/** Настоящее нажатие. `code` — место клавиши, `key` — буква, `ctrl` — вместе с Ctrl. */
const press = async (key, code, keyCode, ctrl = false) => {
  for (const type of ['rawKeyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: keyCode, modifiers: ctrl ? 2 : 0 });
};
const type = (text) => send('Input.insertText', { text });

let code = 0;
try {
  send = await connect();
  await sleep(1500);
  console.log('  движок', await js('return navigator.userAgent'));
  await js("window.__err=[];addEventListener('error',e=>__err.push(e.message));addEventListener('unhandledrejection',e=>__err.push(JSON.stringify(e.reason)))");
  await until('проект открылся', () => js('return document.querySelectorAll(".row").length>0'));
  await until('копия дня', () => existsSync(join(root, '.fabula', 'copies')));
  await click('Сценарий');
  await click('Сценарий/Серия 1, план.md');
  await js('document.querySelector(".cm-content").focus()');
  await press('End', 'End', 35, true);
  await type(' и начало.');
  await until('автосохранение', () => readFileSync(plan, 'utf8').endsWith('Конец и начало.'));
  if (!readFileSync(plan, 'utf8').includes('Завязка\r\n\r\n')) throw new Error('переводы строк Windows потерялись');
  await shot('1-script');
  writeFileSync(join(root, 'Сценарий', 'Из Блокнота.md'), 'привет');
  await until('слежение за папкой', () => js(`${row} return !!r`, 'Сценарий/Из Блокнота.md'));
  await click('Референсы');
  await click('Референсы/точка #1.png');
  await until('картинка', () => js('return document.querySelector(".viewer img")?.naturalWidth===2'));
  await shot('2-image');
  await click('Аудио');
  await click('Аудио/Эффекты');
  await click('Аудио/Эффекты/Удар кристалла.wav');
  await until('звук', () => js('return Math.round((document.querySelector("audio")?.duration||0)*10)===10'));
  await js('const a=document.querySelector("audio");a.muted=true;a.currentTime=.5;return a.play().then(()=>1,()=>0)');
  await until('перемотка', () => js('return document.querySelector("audio").currentTime>=.5'));
  await shot('3-sound');
  // Русская раскладка: на месте запятой стоит «б».
  await press('б', 'Comma', 188, true);
  await until('настройки', () => js('return !!document.querySelector(".settings")'));
  await sleep(700);
  await shot('4-settings');
  const errors = await js('return __err');
  if (errors.length) throw new Error(`ошибки в окне: ${errors.join('; ')}`);
  // Закрытие как крестиком: последняя правка должна попасть в файл.
  await press('Escape', 'Escape', 27);
  await js(`${row} r.click()`, 'Сценарий/Серия 1, план.md');
  await sleep(600);
  await js('document.querySelector(".cm-content").focus()');
  await press('End', 'End', 35, true);
  await type(' Занавес.');
  execFileSync('taskkill', ['/PID', String(app.pid)]);
  await until('закрытие', () => ended !== null);
  if (!readFileSync(plan, 'utf8').endsWith('Занавес.')) throw new Error('правка перед закрытием потерялась');
  console.log('  ok правка перед закрытием');
} catch (e) {
  console.error(e);
  code = 1;
} finally {
  app.kill();
}
process.exit(code);
