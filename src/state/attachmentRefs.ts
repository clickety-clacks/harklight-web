// The attachment:N convention: a Markdown image or link whose destination is
// attachment:N names the Nth file (from one) of the same message revision or
// Chat entry. One that stands alone on its line is drawn where it stands.

import { fromMarkdown } from 'mdast-util-from-markdown';

type Child = Extract<ReturnType<typeof fromMarkdown>['children'][number], { type: 'paragraph' }>['children'][number];

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'file'; index: number; label: string };

const REF = /^attachment:([1-9][0-9]*)$/;

const words = (node: Child): string =>
  'value' in node ? node.value : node.type === 'image' ? node.alt ?? '' : 'children' in node ? (node.children as Child[]).map(words).join('') : '';

/** The text cut at its stand-alone references. */
export function placedParts(source: string): Part[] {
  const text = source.replace(/\r\n?/g, '\n');
  if (!text.includes('](attachment:')) return [{ kind: 'text', text }];
  const parts: Part[] = [];
  let done = 0;
  const addText = (to: number) => {
    const between = text.slice(done, to).replace(/^\s*\n|\n\s*$/g, '');
    if (between.trim()) parts.push({ kind: 'text', text: between });
  };
  // Only a top-level paragraph: a reference in code, a list or a quote is text.
  for (const block of fromMarkdown(text).children) {
    if (block.type !== 'paragraph') continue;
    for (const node of block.children) {
      if (node.type !== 'image' && node.type !== 'link') continue;
      const ref = REF.exec(node.url);
      if (!ref) continue;
      const from = node.position!.start.offset!;
      const to = node.position!.end.offset!;
      const end = text.indexOf('\n', to);
      if (text.slice(text.lastIndexOf('\n', from - 1) + 1, from).trim() || text.slice(to, end < 0 ? text.length : end).trim()) continue;
      addText(from);
      parts.push({ kind: 'file', index: Number(ref[1]), label: node.type === 'image' ? node.alt ?? '' : words(node) });
      done = to;
    }
  }
  addText(text.length);
  return parts;
}

/** The text with a reference to the Nth file added at `at`, on a line of its own. */
export function insertRef(text: string, at: number, index: number, name: string): { text: string; caret: number } {
  const before = text.slice(0, at).replace(/\n+$/, '');
  const after = text.slice(at).replace(/^\n+/, '');
  const head = `${before}${before ? '\n\n' : ''}![${name.replace(/[\\[\]]/g, '\\$&')}](attachment:${index})`;
  return { text: after ? `${head}\n\n${after}` : head, caret: head.length };
}

/** The text after the Nth file is taken out of the list: its references go, and
 * later ones move down with their files. */
export function removeRefs(text: string, index: number): string {
  return text.replace(/!?\[((?:\\.|[^\\[\]])*)\]\(attachment:([1-9][0-9]*)\)/g, (all, label: string, n: string) => {
    if (Number(n) === index) return label.replace(/\\(.)/g, '$1');
    return Number(n) > index ? all.replace(/\d+\)$/, `${Number(n) - 1})`) : all;
  });
}
