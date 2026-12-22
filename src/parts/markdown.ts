import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorSelection, EditorState, type Extension, type Range } from '@codemirror/state';
import { Decoration, EditorView, keymap, placeholder, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { docs, fromDisk } from '../core/docs';
import { tr, type Key } from '../core/i18n';
import { setting } from '../core/settings';
import { extOf } from '../core/tree';
import { insertMenu } from './insert';
import { framesWatch, relook, wikiInline } from './wiki';

export { relook } from './wiki';

class Rule extends WidgetType {
  override eq() { return true; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'dv cm-rule';
    return el;
  }
}
class Dot extends WidgetType {
  override eq() { return true; }
  toDOM() {
    const el = document.createElement('span');
    el.className = 'cm-dot';
    el.textContent = '•';
    return el;
  }
}
class Check extends WidgetType {
  constructor(private on: boolean) { super(); }
  override eq(o: Check) { return o.on === this.on; }
  toDOM(view: EditorView) {
    const el = document.createElement('input');
    el.type = 'checkbox';
    el.checked = this.on;
    el.className = 'cm-check';
    el.setAttribute('aria-label', tr()('doc.check'));
    el.onmousedown = (e) => e.preventDefault();
    el.onclick = () => {
      const at = view.posAtDOM(el);
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: this.on ? ' ' : 'x' } });
    };
    return el;
  }
  override ignoreEvent() { return true; }
}

const rule = Decoration.replace({ widget: new Rule() });
const dot = Decoration.replace({ widget: new Dot() });
const gone = Decoration.replace({});
const faint = Decoration.mark({ class: 'md-tag' });
const MARK: Record<string, Decoration> = Object.fromEntries(
  (['StrongEmphasis', 'Emphasis', 'Strikethrough', 'InlineCode', 'Link', 'URL'] as const).map((n) => [n, Decoration.mark({ class: `md-${n}` })]),
);
const LINE: Record<string, Decoration> = Object.fromEntries(
  ['md-h1', 'md-h2', 'md-h3', 'md-h4', 'md-quote', 'md-code', 'md-item'].map((c) => [c, Decoration.line({ class: c })]),
);

function decorate(view: EditorView): DecorationSet {
  const { state } = view;
  const out: Range<Decoration>[] = [];
  const hide = setting().marks;
  const touched = (from: number, to: number) => !hide || (view.hasFocus && state.selection.ranges.some((r) => r.from <= to && r.to >= from));
  const onLine = (pos: number) => { const l = state.doc.lineAt(pos); return touched(l.from, l.to); };
  const lines = (from: number, to: number, look: Decoration) => {
    for (let p = from; p <= to; ) {
      const l = state.doc.lineAt(p);
      out.push(look.range(l.from));
      p = l.to + 1;
    }
  };
  // Ссылки `[[…]]` рисует wiki.ts; разбор Markdown видит в них свои ссылки и картинки, их пропускаем.
  const wiki = wikiInline(view, out, touched);
  const inWiki = (a: number, b: number) => wiki.some(([f, t]) => a >= f && b <= t);
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from, to,
      enter: (n) => {
        if ((n.name === 'Link' || n.name === 'Image' || n.name === 'LinkMark' || n.name === 'URL') && inWiki(n.from, n.to)) return false;
        const head = /^(?:ATX|Setext)Heading(\d)$/.exec(n.name);
        if (head) return void lines(n.from, n.from, LINE[`md-h${Math.min(4, Number(head[1]))}`]!);
        const look = MARK[n.name];
        if (look && n.to > n.from) out.push(look.range(n.from, n.to));
        const parent = n.node.parent;
        switch (n.name) {
          case 'HeaderMark': {
            // Вместе с решёткой прячем пробел после неё.
            const l = state.doc.lineAt(n.from);
            if (!onLine(n.from) && n.from === l.from && n.to < l.to) out.push(gone.range(n.from, Math.min(l.to, n.to + 1)));
            break;
          }
          case 'EmphasisMark': case 'StrikethroughMark': case 'CodeMark': case 'LinkMark':
            if (parent && parent.name !== 'FencedCode' && !touched(parent.from, parent.to)) out.push(gone.range(n.from, n.to));
            break;
          case 'URL':
            if (parent?.name === 'Link' && !touched(parent.from, parent.to)) out.push(gone.range(n.from, n.to));
            break;
          case 'Blockquote': lines(n.from, n.to, LINE['md-quote']!); break;
          case 'QuoteMark':
            if (!onLine(n.from)) out.push(gone.range(n.from, Math.min(state.doc.lineAt(n.from).to, n.to + 1)));
            break;
          case 'FencedCode': lines(n.from, n.to, LINE['md-code']!); break;
          case 'ListItem': lines(n.from, n.from, LINE['md-item']!); break;
          case 'ListMark': {
            const bullet = /[-*+]/.test(state.sliceDoc(n.from, n.to));
            const task = n.node.nextSibling?.name === 'Task';
            if (bullet && !onLine(n.from)) out.push((task ? gone : dot).range(n.from, task ? Math.min(state.doc.lineAt(n.from).to, n.to + 1) : n.to));
            break;
          }
          case 'TaskMarker':
            if (!onLine(n.from)) out.push(Decoration.replace({ widget: new Check(/x/i.test(state.sliceDoc(n.from, n.to))) }).range(n.from, n.to));
            break;
          case 'HorizontalRule':
            if (!onLine(n.from)) out.push(rule.range(n.from, n.to));
            break;
        }
      },
    });
  }
  // Метка реплики `^номер` нужна программе, а человеку видна, только пока курсор на этой строке.
  for (const { from, to } of view.visibleRanges) {
    for (let p = from; p <= to; ) {
      const l = state.doc.lineAt(p);
      const tag = /\s+\^[A-Za-z0-9-]+$/.exec(l.text);
      if (tag) out.push((onLine(l.from) ? faint : gone).range(l.from + tag.index, l.to));
      p = l.to + 1;
    }
  }
  return Decoration.set(out, true);
}

const live = ViewPlugin.fromClass(
  class {
    deco: DecorationSet;
    constructor(view: EditorView) { this.deco = decorate(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || syntaxTree(u.state) !== syntaxTree(u.startState) || u.transactions.some((t) => t.effects.some((e) => e.is(relook)))) {
        this.deco = decorate(u.view);
      }
    }
  },
  { decorations: (p) => p.deco },
);

/** Жирный и курсив: ставит знаки вокруг выделения, а если они уже стоят, убирает. */
export function wrap(view: EditorView, sign: '**' | '*'): void {
  const { state } = view;
  const n = sign.length;
  const alone = (text: string) => sign !== '*' || !/\*\*$|^\*\*/.test(text);
  view.dispatch(
    state.changeByRange((r) => {
      const word = r.empty ? (state.wordAt(r.head) ?? r) : r;
      const { from, to } = word;
      const out = state.sliceDoc(Math.max(0, from - n), from) === sign && state.sliceDoc(to, to + n) === sign;
      const strip = out && alone(state.sliceDoc(Math.max(0, from - 2), from)) && alone(state.sliceDoc(to, to + 2));
      if (strip) {
        return { changes: [{ from: from - n, to: from }, { from: to, to: to + n }], range: EditorSelection.range(r.anchor - n, r.head - n) };
      }
      return { changes: [{ from, insert: sign }, { from: to, insert: sign }], range: EditorSelection.range(r.anchor + n, r.head + n) };
    }),
    { userEvent: 'input', scrollIntoView: true },
  );
  view.focus();
}

const words = new Compartment();
const phrases = (): Extension => {
  const t = tr();
  const map: Record<string, Key> = {
    Find: 'find.find', Replace: 'find.replace', next: 'find.next', previous: 'find.prev', all: 'find.all', 'match case': 'find.case', 'by word': 'find.word',
    regexp: 'find.regexp', replace: 'find.one', 'replace all': 'find.every', close: 'common.close', 'current match': 'find.current', 'on line': 'find.line',
    'replaced match on line $': 'find.done', 'replaced $ matches': 'find.doneAll',
  };
  return [
    EditorState.phrases.of(Object.fromEntries(Object.entries(map).map(([en, key]) => [en, t(key)]))),
    placeholder(t('doc.empty')),
    EditorView.contentAttributes.of({ 'aria-label': t('doc.label') }),
  ];
};
export const newWords = () => words.reconfigure(phrases());

export function makeState(text: string, path: string): EditorState {
  const md = ['md', 'txt', 'fountain'].includes(extOf(path));
  return EditorState.create({
    doc: text,
    extensions: [
      history(),
      search({ top: true }),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      EditorState.allowMultipleSelections.of(true),
      EditorState.tabSize.of(2),
      md ? [markdown({ base: markdownLanguage }), live, framesWatch, insertMenu] : [],
      words.of(phrases()),
      EditorView.contentAttributes.of(() => ({ spellcheck: setting().spell ? 'true' : 'false', autocorrect: 'off' })),
      EditorView.updateListener.of((u) => {
        const doc = docs.current;
        if (doc && (u.docChanged || u.selectionSet)) {
          if (u.docChanged) docs.edited(doc, u.state, u.transactions.every((t) => !t.docChanged || t.annotation(fromDisk)));
          else doc.state = u.state;
        }
      }),
      keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap, indentWithTab]),
    ],
  });
}
