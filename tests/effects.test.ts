import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx$/.test(e.name) ? [join(d, e.name)] : []));

// В Edge 158 scrollIntoView и похожие вызовы возвращают обещание. Если эффект вернёт его React, окно упадёт при уборке.
it('эффекты без скобок не возвращают случайное значение', () => {
  const bad = files('src').flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/use(?:Layout)?Effect\(\(\) => (?!\{|void )[^\n]*/g)].map((m) => `${f}: ${m[0]}`));
  expect(bad.filter((l) => !/useEffect\(load, /.test(l))).toEqual([]);
});
