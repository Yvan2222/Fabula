// Запускает готовую программу в настоящей Windows и проходит главное: открыть проект, написать, сохранить, показать картинку и звук.
// Подключается к окну через отладочный порт WebView2, ничего ставить не нужно.
// Запуск: node tests/smoke.mjs <путь к fabula.exe> <папка для снимков>
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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

// Материалы для папки ноды: лежат снаружи проекта, как скачанные файлы.
const PNG = readFileSync(join(root, 'Референсы', 'точка #1.png')), WAV = readFileSync(join(root, 'Аудио', 'Эффекты', 'Удар кристалла.wav'));
const load = join(root, '..', 'Загрузки');
mkdirSync(join(load, 'Кадры боя'), { recursive: true });
writeFileSync(join(load, 'Замок.png'), PNG);
for (let i = 1; i <= 6; i++) writeFileSync(join(load, 'Кадры боя', `кадр ${i}.png`), PNG);
writeFileSync(join(load, 'Шаги.wav'), WAV);
writeFileSync(join(load, 'Погоня.webm'), readFileSync(new URL('./clip.webm', import.meta.url)));
mkdirSync(join(root, 'Реплики'));
const said = join(root, 'Реплики', 'Чародей света.md');
writeFileSync(said, 'Кристалл наш.\r\n\r\nНе отдам.\r\n');

const cfg = join(process.env.APPDATA, 'com.yvan2222.fabula');
mkdirSync(cfg, { recursive: true });
writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ recent: [{ path: root, name: 'Мой сериал' }], reopen: true }));

// Порт включают снаружи: как именно, написано в .github/workflows/build.yml.
const PORT = 9333;
const app = spawn(exe, [], { stdio: 'inherit' });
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
/** Настоящая мышь: нажать в первой точке, провести через остальные и отпустить. */
const drag = async (...points) => {
  const at = (kind, [x, y], buttons) => send('Input.dispatchMouseEvent', { type: kind, x, y, button: kind === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: kind === 'mouseMoved' ? 0 : 1 });
  await at('mouseMoved', points[0], 0);
  await at('mousePressed', points[0], 1);
  for (let i = 1; i < points.length; i++) for (let k = 1; k <= 8; k++) { const [a, b] = [points[i - 1], points[i]]; await at('mouseMoved', [a[0] + ((b[0] - a[0]) * k) / 8, a[1] + ((b[1] - a[1]) * k) / 8], 1); await sleep(15); }
  await at('mouseReleased', points.at(-1), 0);
  await sleep(300);
};
/** Середина ноды на экране. */
const node = (name) => js('const n=[...document.querySelectorAll(".nd:not(.soon)")].find(e=>e.querySelector("b")?.textContent===arguments[0]);if(!n)return null;const r=n.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2+6]', name);
const draft = async (name) => {
  await until(`заготовка «${name}»`, () => js('return document.activeElement?.closest(".nd.soon")!=null'));
  await type(name);
  await press('Enter', 'Enter', 13);
  await until(`нода «${name}»`, () => node(name));
  await sleep(250);
};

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
  await press('Escape', 'Escape', 27);
  await sleep(500);

  // Схема: ноды, папки, перенос и отмена.
  await js('document.querySelector(".rail .ib:nth-of-type(3)").click()');
  await until('каталог схем', () => js('return !!document.querySelector(".page .btn.main")'));
  await js('document.querySelector(".page .btn.main").click()');
  await until('окно новой схемы', () => js('return document.querySelectorAll(".modal input").length===2'));
  for (const [i, text] of ['Серия 1', 'Основная линия'].entries()) { await js('const e=document.querySelectorAll(".modal input")[arguments[0]];e.focus();e.select()', i); await type(text); }
  await js('document.querySelector(".modal .btn.main").click()');
  const map = join(root, 'Схемы', 'Серия 1', 'Основная линия');
  await until('схема на диске', () => existsSync(join(map, 'схема.json')));
  await until('поле схемы', () => js('return document.activeElement?.className==="graph"'));
  // Русская раскладка: на месте N стоит «т», на месте B — «и».
  for (const name of ['Манодрево', 'Спор чародеев', 'Кто там?']) { await press('т', 'KeyN', 78); await draft(name); }
  await drag(await node('Спор чародеев'));
  for (const name of ['Перемирие', 'Клятва']) { await press('и', 'KeyB', 66); await draft(name); }
  await until('папки веток', () => existsSync(join(map, 'Спор чародеев', 'Перемирие', 'Клятва', 'нода.json')) && existsSync(join(map, 'Кто там', 'сценарий.md')));
  await press('0', 'Digit0', 48);
  await sleep(400);
  await shot('5-scheme');
  const [a, b] = [await node('Манодрево'), await node('Спор чародеев')];
  await drag(await node('Перемирие'), [(a[0] + b[0]) / 2, a[1] + 4]);
  await until('ветвь встала в линию вместе с папкой', () => existsSync(join(map, 'Перемирие', 'Клятва', 'сценарий.md')));
  await press('я', 'KeyZ', 90, true);
  await until('отмена вернула папку', () => existsSync(join(map, 'Спор чародеев', 'Перемирие', 'Клятва', 'сценарий.md')));
  await until('нода на месте', () => js('return [...document.querySelectorAll(".nd")].some(e=>e.querySelector("b")?.textContent==="Клятва"&&e.querySelector(".ear").textContent==="2.1.1")'));
  renameSync(join(map, 'Манодрево'), join(map, 'Древо маны'));
  await until('новое имя из Проводника', () => node('Древо маны'));
  await drag(await node('Древо маны'));
  await press('Enter', 'Enter', 13);
  await until('сценарий ноды', () => js('return document.activeElement?.className.includes("cm-content")'));
  await type('Корни светятся.');
  await until('текст ноды на диске', () => readFileSync(join(map, 'Древо маны', 'сценарий.md'), 'utf8').includes('Корни светятся.'));
  await js('document.querySelector(".rail .ib:nth-of-type(3)").click()');
  await sleep(600);
  await shot('6-schemes');

  // Папка ноды: бросок файлов на ноду, мини-обзор, раскадровка, звук, реплики.
  const card = join(map, 'Спор чародеев', 'нода.json');
  const pins = () => JSON.parse(readFileSync(card, 'utf8'));
  const emit = (event, payload) => js('return window.__TAURI_INTERNALS__.invoke("plugin:event|emit",{event:"tauri://"+arguments[0],payload:arguments[1]})', event, payload);
  const drop = async (paths, [x, y]) => {
    const d = await js('return devicePixelRatio'), position = { x: x * d, y: y * d };
    await emit('drag-enter', { paths, position });
    await emit('drag-over', { position });
    await sleep(200);
    await emit('drag-drop', { paths, position });
  };
  await js(`${row} r.click()`, 'Схемы/Серия 1/Основная линия');
  await until('снова схема', () => node('Спор чародеев'));
  await sleep(400);
  await drop(['Замок.png', 'Кадры боя', 'Шаги.wav', 'Погоня.webm'].map((n) => join(load, n)), await node('Спор чародеев'));
  await until('файлы закрепились', () => pins().sounds?.length === 1);
  const want = { refs: ['Референсы/Замок.png'], boards: ['Раскадровки/Кадры боя', 'Раскадровки/Погоня.webm'], sounds: ['Аудио/Шаги.wav'] };
  for (const [k, v] of Object.entries(want)) if (JSON.stringify(pins()[k]) !== JSON.stringify(v)) throw new Error(`${k}: ${JSON.stringify(pins()[k])}`);
  await until('счётчики на ноде', () => js('return [...document.querySelectorAll(".nd .counts")].some(e=>e.textContent.replace(/\\s/g,"")==="121")'));
  const at = await node('Спор чародеев');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0] - 4, y: at[1], button: 'none', buttons: 0 });
  await sleep(50);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1], button: 'none', buttons: 0 });
  await until('мини-обзор', () => js('return document.querySelector(".glance .peekpics > div img")?.naturalWidth===2'));
  const frame = () => js('return document.querySelector(".glance .peekboard img")?.src');
  const first = await frame();
  await until('раскадровка играет в обзоре', async () => (await frame()) !== first);
  await shot('7-peek');
  await drag(at);
  await press('Enter', 'Enter', 13);
  await until('папка ноды', () => js('return document.querySelector(".nodepage .tile img")?.naturalWidth===2'));
  await until('длина звука', () => js('return document.querySelector(".soundrow small")?.textContent.includes("0:01")'));
  await js('document.querySelector(".soundrow .play").click()');
  await until('звук играет', () => js('return parseFloat(document.querySelector(".track i")?.style.width)>5'));
  await js('[...document.querySelectorAll(".boardtabs button")].find(e=>e.textContent==="Погоня").click()');
  await until('видео открылось', () => js('return document.querySelector(".screen video")?.duration>1.5'));
  await js('document.querySelector(".deck .play").click()');
  await until('видео играет', () => js('return document.querySelector(".screen video").currentTime>.2'));
  await shot('8-node');
  // Переименование файла, который только что играл: Windows не должна считать его занятым, а нода — потерять.
  await js('return window.__TAURI_INTERNALS__.invoke("file_rename",arguments[0])', { path: 'Аудио/Шаги.wav', name: 'Шаги по пеплу.wav' });
  await until('ссылка пошла за файлом', () => pins().sounds[0] === 'Аудио/Шаги по пеплу.wav');
  await until('нода показывает новое имя', () => js('return document.querySelector(".soundrow span")?.textContent==="Шаги по пеплу"'));
  await js('document.querySelector("[data-slot=lines] header .btn").click()');
  await until('реплики каталога', () => js('return document.querySelectorAll(".pickrow").length===2'));
  await js('[...document.querySelectorAll(".pickrow")].find(e=>e.textContent.includes("Не отдам")).click()');
  await js('document.querySelector(".modal .btn.main").click()');
  await until('реплика закреплена', () => pins().lines?.length === 1);
  if (!/^Кристалл наш\.\r\n\r\nНе отдам\. \^[a-z0-9]+\r\n$/.test(readFileSync(said, 'utf8'))) throw new Error(`файл персонажа: ${JSON.stringify(readFileSync(said, 'utf8'))}`);
  await js('document.querySelector(".whobox input").focus()');
  await type('Рыцарь');
  await press('Enter', 'Enter', 13);
  await type('Отойди.');
  await press('Enter', 'Enter', 13);
  await until('новая реплика', () => pins().lines?.length === 2 && readFileSync(join(root, 'Реплики', 'Рыцарь.md'), 'utf8').startsWith('Отойди. ^'));
  await js('const b=atob(arguments[0]),u=Uint8Array.from(b,c=>c.charCodeAt(0)),d=new DataTransfer();d.items.add(new File([u],"image.png",{type:"image/png"}));document.body.dispatchEvent(new ClipboardEvent("paste",{clipboardData:d,bubbles:true,cancelable:true}))', PNG.toString('base64'));
  await until('картинка из буфера', () => pins().refs?.length === 2 && existsSync(join(root, ...pins().refs[1].split('/'))));
  await sleep(500);
  await shot('9-node');

  // Мир: карточка, модели из Blender и Blockbench, связь со сценой.
  const models = fileURLToPath(new URL('./models/', import.meta.url));
  for (const f of ['рыцарь.obj', 'рыцарь.mtl', 'рыцарь.glb', 'дракон.bbmodel']) writeFileSync(join(load, f), readFileSync(join(models, f)));
  mkdirSync(join(load, 'textures'), { recursive: true });
  for (const f of ['броня.png', 'меч.png', 'плащ.png', 'плечо.png', 'шлем лицо.png']) writeFileSync(join(load, 'textures', f), readFileSync(join(models, 'textures', f)));
  await js('document.querySelector(".rail .ib:nth-of-type(4)").click()');
  await until('каталог мира', () => js('return !!document.querySelector(".catalog.world")'));
  await js('document.querySelector(".world .btn.main").click()');
  await until('окно новой карточки', () => js('return document.activeElement?.closest(".modal")!=null'));
  await type('Рыцарь');
  // Отправку формы клавишей Enter порт отладки не изображает, поэтому нажимаем кнопку.
  await js('document.querySelector(".modal .btn.main").click()');
  const knight = join(root, 'Мир', 'Персонажи', 'Рыцарь');
  await until('карточка на диске', () => existsSync(join(knight, 'карточка.json')) && existsSync(join(knight, 'карточка.md')));
  await until('страница карточки', () => js('return !!document.querySelector(".cardpage .figure")'));
  const spot = (q) => js('const e=document.querySelector(arguments[0]);e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]', q);
  await drop([join(load, 'рыцарь.obj')], await spot('.figure'));
  await until('OBJ пришёл с материалами и текстурами', () => existsSync(join(knight, 'Модели', 'рыцарь', 'рыцарь.mtl')) && existsSync(join(knight, 'Модели', 'рыцарь', 'шлем лицо.png')));
  await until('модель показалась', () => js('return document.querySelector(".mv")?.dataset.state==="ok"'), 30_000);
  await sleep(800);
  await shot('10-card');
  await drop([join(load, 'рыцарь.glb')], await spot('.figure'));
  await until('GLB рядом с OBJ', () => existsSync(join(knight, 'Модели', 'рыцарь', 'рыцарь.glb')));
  await js('const s=document.querySelector(".cardset select");s.value="glb";s.dispatchEvent(new Event("change",{bubbles:true}))');
  await until('анимации из GLB', () => js('return document.querySelectorAll(".mvbar option").length===2'), 30_000);
  await js('document.activeElement?.blur();[...document.querySelectorAll(".views button")].find(b=>b.textContent.includes("Круг")).click()');
  await until('вид сменился', () => JSON.parse(readFileSync(join(knight, 'карточка.json'), 'utf8')).view === 'circle');
  await sleep(400);
  await shot('11-circle');
  await press('я', 'KeyZ', 90, true);
  await until('Ctrl+Z вернул вид', () => js('return !!document.querySelector(".card.v-portrait")'));
  // Видео и референс в одной карточке: плеер не залезает на референсы ни в одном виде.
  await drop([join(load, 'Погоня.webm')], await spot('.card .part[data-slot=boards]'));
  await until('видео в карточке', () => js('return !!document.querySelector(".card .part[data-slot=boards] .player video")'));
  await drop([join(load, 'Замок.png')], await spot('.card .part[data-slot=refs]'));
  await until('референс в карточке', () => js('return !!document.querySelector(".card .part[data-slot=refs] .tile img")'));
  const spill = 'const bad=[];const parts=[...document.querySelectorAll(".card .part")];for(const p of parts){const b=p.getBoundingClientRect();for(const c of p.querySelectorAll("*")){if(c.closest(".strip")&&!c.classList.contains("strip"))continue;const r=c.getBoundingClientRect();if(r.width&&r.right>b.right+1)bad.push([p.dataset.slot,String(c.className||c.tagName),Math.round(r.right-b.right)])}}for(const a of parts)for(const z of parts){if(a===z||a.contains(z)||z.contains(a))continue;const x=a.getBoundingClientRect(),y=z.getBoundingClientRect();if(x.left<y.right-1&&y.left<x.right-1&&x.top<y.bottom-1&&y.top<x.bottom-1)bad.push(["наслоение",a.dataset.slot,z.dataset.slot])}return bad.slice(0,6)';
  for (const view of ['Портрет', 'Предмет', 'Круг', 'Панорама']) {
    await js('[...document.querySelectorAll(".views button")].find(b=>b.textContent.includes(arguments[0])).click()', view);
    await sleep(700);
    const bad = await js(spill);
    if (bad.length) throw new Error(`вид «${view}»: разделы карточки наслаиваются ${JSON.stringify(bad)}`);
    if (view === 'Портрет') { await spot('.card .part[data-slot=boards]'); await shot('11b-video-refs'); }
  }
  await js('[...document.querySelectorAll(".views button")].find(b=>b.textContent.includes("Портрет")).click()');
  await js('document.querySelector(".tab")?.click();document.querySelector(".rail .ib:nth-of-type(4)").click()');
  await until('снова мир', () => js('return !!document.querySelector(".catalog.world")'));
  await drop([join(load, 'дракон.bbmodel')], await spot('.worldgrid'));
  await until('окно карточки из модели', () => js('return document.querySelector(".modal input")?.value==="дракон"'));
  await js('document.querySelector(".modal .btn.main").click()');
  await until('Blockbench без выгрузки', () => js('return document.querySelector(".mv")?.dataset.state==="ok"&&document.querySelectorAll(".mvbar option").length===2'), 30_000);
  await sleep(600);
  await shot('12-blockbench');
  await js('document.querySelector(".rail .ib:nth-of-type(4)").click()');
  await until('снимки моделей в каталоге', () => js('return document.querySelectorAll(".worldtile img.shot").length===2'), 30_000);
  await shot('13-world');
  await js(`${row} r.click()`, 'Схемы/Серия 1/Основная линия');
  await until('схема', () => node('Спор чародеев'));
  await drag(await node('Спор чародеев'));
  await press('Enter', 'Enter', 13);
  await until('папка ноды', () => js('return !!document.querySelector(".cast .btn")'));
  await js('document.querySelector(".cast .btn").click()');
  await until('выбор карточек', () => js('return document.querySelectorAll(".pickpic").length===2'));
  await js('[...document.querySelectorAll(".pickpic")].find(e=>e.textContent.includes("Рыцарь")).click()');
  await until('карточка выбрана', () => js('return !document.querySelector(".modal .btn.main").disabled'));
  await js('document.querySelector(".modal .btn.main").click()');
  await until('карточка в сцене', () => pins().cards?.[0] === 'Мир/Персонажи/Рыцарь');
  const link = await spot('.cast .cardlink');
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: link[0], y: link[1], button: 'none', buttons: 0 });
  await until('подсказка карточки', () => js('return document.querySelector(".cardtip h3")?.textContent==="Рыцарь"'));
  await sleep(600);
  await shot('14-tip');

  // Планирование: ссылки на ноду и карточку, звук прямо из строки, кадр крупно и меню «@».
  writeFileSync(plan, `${readFileSync(plan, 'utf8')}\r\n\r\n[[Спор чародеев]] и [[Рыцарь]]. ![[Шаги по пеплу.wav]]\r\n![[Погоня.webm]]\r\n`);
  await sleep(800);
  await js(`${row} r.click()`, 'Сценарий/Серия 1, план.md');
  await until('ссылка на ноду в тексте', () => js('return !!document.querySelector(".cm-chip.k-node")'));
  await until('ссылка на карточку в тексте', () => js('return !!document.querySelector(".cm-chip.k-card")'));
  await until('звук в тексте', () => js('return !!document.querySelector(".soundchip")'));
  await until('кадр в плеере над текстом', () => js('return !!document.querySelector(".gallery .gview video")'));
  await js('document.querySelector(".soundchip").click()');
  await until('звук играет из строки', () => js('return !!document.querySelector(".soundchip.on")'));
  await shot('15-plan');
  await js('document.querySelector(".soundchip").click()');
  await js('document.querySelector(".cm-content").focus()');
  await press('End', 'End', 35, true);
  await press('Enter', 'Enter', 13);
  await type('@');
  await type('спор');
  await until('меню «@»', () => js('return document.querySelector(".insertmenu .menurow[aria-selected=true] .name")?.textContent==="Спор чародеев"'));
  await shot('16-menu');
  await press('Enter', 'Enter', 13);
  await until('ссылка вставлена', () => readFileSync(plan, 'utf8').trimEnd().endsWith('[[Спор чародеев]]'));
  console.log('  ok ссылки, звук из строки и меню «@»');

  // Круговое меню: Ctrl+Пробел, раздел «Аудиозаметки», запись с микрофона-заглушки.
  await press(' ', 'Space', 32, true);
  await until('круговое меню', () => js('return document.querySelectorAll(".wheel .wheelitem").length === 8'));
  await shot('17-wheel');
  await press('6', 'Digit6', 54);
  await until('список аудиозаметок', () => js('return !!document.querySelector(".wheellist .recrow")'));
  await press('Enter', 'Enter', 13);
  await until('идёт запись', () => js('return !!document.querySelector(".recorder .recdot.on") || document.querySelector(".recorder.bad")?.innerText'));
  const bad = await js('return document.querySelector(".recorder.bad")?.innerText ?? ""');
  if (bad) throw new Error(`запись не началась: ${bad}`);
  await sleep(1500);
  await shot('18-recording');
  await js('document.querySelector(".recorder .btn.main").click()');
  await until('заметка вставлена', () => /!\[\[[^\]]*Заметка \d\d\.\d\d[^\]]*\]\]\s*$/.test(readFileSync(plan, 'utf8')));
  const notes = readdirSync(join(root, 'Аудио', 'Заметки'));
  if (!notes.some((n) => n.endsWith('.wav') && statSync(join(root, 'Аудио', 'Заметки', n)).size > 10000)) throw new Error(`нет файла заметки: ${notes.join(', ')}`);
  console.log('  ok круговое меню и запись заметки');

  // Подсказки по F1 показывают сочетания из настроек.
  await press('F1', 'F1', 112);
  await until('подсказки', () => js('return (document.querySelector(".help")?.innerText ?? "").includes("Ctrl+Пробел")'));
  await shot('19-help');
  await press('Escape', 'Escape', 27);
  await until('подсказки закрыты', () => js('return !document.querySelector(".help")'));
  console.log('  ok подсказки по F1');

  // Обучение из подсказок: учебный проект в «Документах», шаги стрелкой, в конце возврат в свой проект.
  const tourCard = 'const c=document.querySelector(".tourcard");';
  const titled = (title) => js(`${tourCard} return c?.querySelector("h2")?.textContent===arguments[0] && c.getAttribute("aria-busy")==="false"`, title);
  await press('F1', 'F1', 112);
  await until('кнопка «Обучение»', () => js('return [...document.querySelectorAll(".modal .btn")].some((b)=>b.textContent==="Обучение")'));
  await js('[...document.querySelectorAll(".modal .btn")].find((b)=>b.textContent==="Обучение").click()');
  await until('приветствие', () => titled('Добро пожаловать в Фабулу'));
  await js(`${tourCard} c.querySelector(".btn.main").click()`);
  await until('учебный проект', () => titled('Каталог'), 60_000);
  const sample = join(homedir(), 'Documents', 'Фабула', 'Учебный проект');
  for (const need of [['Раскадровки', 'Удар посохом', 'кадр 12.png'], ['Мир', 'Предметы', 'Посох манодрева', 'посох.obj'], ['Сценарий', 'Серия 1, план.md']]) {
    if (!existsSync(join(sample, ...need))) throw new Error(`в учебном проекте нет ${need.join('/')}`);
  }
  await shot('20-tour');
  for (const title of ['Четыре главные кнопки', 'Схема сюжета', 'Нода — это папка', 'Папка ноды', 'План серии', 'Круговое меню', 'Плеер кадров', 'Мир', 'Готово!']) {
    await press('ArrowRight', 'ArrowRight', 39);
    await until(`шаг «${title}»`, () => titled(title));
    if (title === 'Круговое меню') await shot('21-tour-wheel');
  }
  await shot('22-tour-done');
  await js(`${tourCard} c.querySelector(".btn.main").click()`);
  await until('свой проект снова открыт', () => js('return !document.querySelector(".tour") && (document.querySelector(".sidehead")?.textContent ?? "").includes("Мой сериал")'));
  await until('план на месте', () => js(`${row} return !!r`, 'Сценарий/Серия 1, план.md'));
  console.log('  ok обучение из подсказок и возврат в свой проект');

  const errors = await js('return __err');
  if (errors.length) throw new Error(`ошибки в окне: ${errors.join('; ')}`);
  // Закрытие как крестиком: последняя правка должна попасть в файл.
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
