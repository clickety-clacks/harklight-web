// The attachment:N convention: a Markdown image or link whose destination is
// attachment:N names the Nth file (from one) of the same message revision or
// Chat entry. One that is a paragraph of its own is drawn where it stands.

import { fromMarkdown } from 'mdast-util-from-markdown';

type Child = Extract<ReturnType<typeof fromMarkdown>['children'][number], { type: 'paragraph' }>['children'][number];

export type Part =
  | { kind: 'text'; text: string }
  | { kind: 'file'; index: number; label: string };

const REF = /^attachment:([1-9][0-9]*)$/;

const words = (node: Child): string =>
  'value' in node ? node.value : node.type === 'image' ? node.alt ?? '' : 'children' in node ? (node.children as Child[]).map(words).join('') : '';

function references(text: string) {
  if (!text.includes('attachment:')) return [];
  return fromMarkdown(text).children.flatMap((block) => {
    // Only a top-level paragraph: a reference in code, a list or a quote is text.
    if (block.type !== 'paragraph' || block.children.length !== 1) return [];
    const [node] = block.children;
    if (node.type !== 'image' && node.type !== 'link') return [];
    const ref = REF.exec(node.url);
    if (!ref) return [];
    return [{
      index: Number(ref[1]),
      label: node.type === 'image' ? node.alt ?? '' : words(node),
      start: node.position!.start.offset!,
      end: node.position!.end.offset!,
    }];
  });
}

/** The text cut at the references that are paragraphs of their own. */
export function placedParts(source: string): Part[] {
  const text = source.replace(/\r\n?/g, '\n');
  const parts: Part[] = [];
  let done = 0;
  const addText = (to: number) => {
    const between = text.slice(done, to).replace(/^\s*\n|\n\s*$/g, '');
    if (between.trim()) parts.push({ kind: 'text', text: between });
  };
  for (const { index, label, start, end } of references(text)) {
    addText(start);
    parts.push({ kind: 'file', index, label });
    done = end;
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
  let edited = text;
  for (const ref of references(text).reverse()) {
    if (ref.index < index) continue;
    const marker = text.slice(ref.start, ref.end);
    // Keep the original label and optional title. Match the closing bracket
    // of the label by skipping escapes and following nested brackets.
    let depth = 0;
    let labelEnd = 0;
    for (const match of marker.matchAll(/\\[\s\S]|[\[\]]/g)) {
      if (match[0] === '[') depth++;
      if (match[0] === ']' && --depth === 0) {
        labelEnd = match.index;
        break;
      }
    }
    const replacement = ref.index === index ? ref.label :
      marker.slice(0, labelEnd) + marker.slice(labelEnd).replace(/^(\]\(\s*<?)[^\s>)]+/, `$1attachment:${ref.index - 1}`);
    edited = edited.slice(0, ref.start) + replacement + edited.slice(ref.end);
  }
  return edited;
}
