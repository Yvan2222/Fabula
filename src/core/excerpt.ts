/** Текст без знаков разметки для короткого показа. Заголовки пропускаем, если есть что-то ещё. */
export function excerpt(md: string, limit = 420): string {
  const clean = (s: string) => s.replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/(^|\s)[*_](\S[^*_]*)[*_](?=\s|[.,!?:;]|$)/g, '$1$2').replace(/\s+\^[A-Za-z0-9-]+$/, '').trim();
  const out: string[] = [], heads: string[] = [];
  let size = 0;
  for (const raw of md.split('\n')) {
    const line = raw.trim();
    if (!line || /^(```|~~~)/.test(line) || /^([-*_]\s*){3,}$/.test(line)) continue;
    const head = /^#{1,6}\s+(.*)/.exec(line);
    if (head) { heads.push(clean(head[1]!)); continue; }
    const text = clean(line.replace(/^(>\s*)+/, '').replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, ''));
    if (!text) continue;
    out.push(text);
    size += text.length;
    if (size >= limit) break;
  }
  const text = (out.length ? out : heads).join('\n');
  if (text.length <= limit) return text;
  // Обрываем на слове, а не посреди него.
  const part = text.slice(0, limit);
  return `${part.slice(0, Math.max(part.lastIndexOf(' '), part.lastIndexOf('\n'), limit * 0.7)).trimEnd()}…`;
}
