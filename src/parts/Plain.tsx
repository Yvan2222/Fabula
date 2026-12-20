import type { ReactNode } from 'react';

/** Текст с разметкой без редактора: абзацы, заголовки, списки, цитаты, жирный и курсив. */
export function Plain({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const rows = text.replace(/\r/g, '').split('\n');
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const head = /^(#{1,6})\s+(.*)/.exec(row);
    if (!row.trim()) continue;
    if (head) { out.push(<h3 key={i} className="hd">{inline(head[2]!)}</h3>); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(row)) { out.push(<div key={i} className="dv" />); continue; }
    const kind = (r: string) => (/^\s*([-*+]|\d+[.)])\s+/.test(r) ? 'item' : /^\s*>/.test(r) ? 'quote' : r.trim() ? 'text' : '');
    const what = kind(row), from = i;
    while (i + 1 < rows.length && kind(rows[i + 1]!) === what && !/^#{1,6}\s/.test(rows[i + 1]!)) i++;
    const part = rows.slice(from, i + 1);
    if (what === 'item') out.push(<ul key={from}>{part.map((r, k) => <li key={k}>{inline(r.replace(/^\s*([-*+]|\d+[.)])\s+(\[[ x]\]\s+)?/i, ''))}</li>)}</ul>);
    else if (what === 'quote') out.push(<blockquote key={from}>{lines(part.map((r) => r.replace(/^\s*>\s?/, '')))}</blockquote>);
    else out.push(<p key={from}>{lines(part)}</p>);
  }
  return <div className="plaintext">{out}</div>;
}
const lines = (rows: string[]) => rows.flatMap((r, i) => (i ? [<br key={`b${i}`} />, <span key={i}>{inline(r)}</span>] : [<span key={i}>{inline(r)}</span>]));
function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)/).map((x, i) => (/^\*\*.+\*\*$/.test(x) ? <b key={i}>{x.slice(2, -2)}</b> : /^\*.+\*$/.test(x) ? <i key={i}>{x.slice(1, -1)}</i> : /^`.+`$/.test(x) ? <code key={i}>{x.slice(1, -1)}</code> : x));
}
