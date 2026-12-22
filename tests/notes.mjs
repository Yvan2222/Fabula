// Что нового в версии: раздел «## 0.7.0» из CHANGELOG.md. Нужен выпуску на GitHub и окну обновления в программе.
import { readFileSync, writeFileSync } from 'node:fs';

const [version, out] = process.argv.slice(2);
// В файл, а не в консоль: так русские буквы не портятся кодировкой консоли Windows.
const say = (text) => (out ? writeFileSync(out, `${text}\n`, 'utf8') : console.log(text));
const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const lines = text.split(/\r?\n/);
const start = lines.findIndex((l) => l.trim() === `## ${version}`);
if (start < 0) {
  say(`Версия ${version}.`);
} else {
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => l.startsWith('## '));
  say((end < 0 ? rest : rest.slice(0, end)).join('\n').trim());
}
