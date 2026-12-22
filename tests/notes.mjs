// Что нового в версии: раздел «## 0.8.0» из CHANGELOG.md. Нужен выпуску на GitHub и окну обновления в программе.
// С флагом --release получается вся страница выпуска: сначала коротко «Установка:» из docs/release-install.md,
// потом «Что нового:». Окну обновления в программе установка ни к чему, туда идёт только что нового.
import { readFileSync, writeFileSync } from 'node:fs';

const [version, out, flag] = process.argv.slice(2);
// В файл, а не в консоль: так русские буквы не портятся кодировкой консоли Windows.
const say = (text) => (out ? writeFileSync(out, `${text}\n`, 'utf8') : console.log(text));
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
const lines = read('../CHANGELOG.md').split(/\r?\n/);
const start = lines.findIndex((l) => l.trim() === `## ${version}`);
let changes = `Версия ${version}.`;
if (start >= 0) {
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  changes = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
}
say(flag === '--release' ? `${read('../docs/release-install.md').trim()}\n\nЧто нового:\n${changes}` : changes);
