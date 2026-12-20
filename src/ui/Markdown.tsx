// Markdown in messages and chat, showing what the iPhone and iPad app shows
// (see markdown-parity). The app keeps a message as one run of text: bold,
// italic, strikethrough, code and links are styled, headings are only bold, and
// blocks are lines with written-out markers ("• ", "1. ", "▏ ", "⸻"). One
// deliberate difference: a single line break stays a line break here (see
// KEEP_LINE_BREAKS). Everything here becomes text nodes; HTML stays literal.
import type { ComponentChildren } from 'preact';
import { useMemo } from 'preact/hooks';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough';
import { gfmTable } from 'micromark-extension-gfm-table';
import { CANDIDATE, link, linkify, trimEnd } from './linkify';

type Root = ReturnType<typeof fromMarkdown>;
type Node = Root | Root['children'][number] | Extract<Root['children'][number], { type: 'list' }>['children'][number]
  | Extract<Root['children'][number], { type: 'table' }>['children'][number]['children'][number]
  | Extract<Root['children'][number], { type: 'paragraph' }>['children'][number];
/** The app reads a single line break as a space; the web keeps it, by product
 * choice. Set to false for exact parity with the app. */
const KEEP_LINE_BREAKS = true;

interface Style { soft?: boolean; strong?: boolean; em?: boolean; del?: boolean; code?: boolean; href?: string; inLink?: boolean }
interface Run extends Style { text: string }

const parse = (text: string) => fromMarkdown(text, {
  extensions: [gfmStrikethrough(), gfmTable()],
  mdastExtensions: [gfmStrikethroughFromMarkdown(), gfmTableFromMarkdown()],
});

/** Where the tables are: there, and only there, `|` ends an address. */
function tables(source: string): [number, number][] {
  const found: [number, number][] = [];
  const look = (node: Node) => {
    if (node.type === 'table') found.push([node.position!.start.offset!, node.position!.end.offset!]);
    else if ('children' in node) for (const child of node.children as Node[]) look(child);
  };
  look(parse(source));
  return found;
}

/** Whether an `_` earlier in the paragraph is still waiting to be closed. */
function underscoreOpen(before: string): boolean {
  // Ends with the address's first letter, so an `_` right before it counts.
  const paragraph = before.slice(before.lastIndexOf('\n\n') + 1).replace(CANDIDATE, 'a');
  const opening = paragraph.match(/(?<![\p{L}\p{N}_])_+(?=[^\s_])/gu)?.length ?? 0;
  const closing = paragraph.match(/(?<=[^\s_])_+(?![\p{L}\p{N}_])/gu)?.length ?? 0;
  return opening > closing;
}

/** Web addresses are set aside while parsing, so `_` and `*` inside them stay
 * as sent. The stand-in starts and ends like the address does (a letter, then a
 * letter or punctuation), so the formatting around it reads the same. */
function protect(source: string) {
  const urls: string[] = [];
  const candidate = new RegExp(CANDIDATE);
  let inTables: [number, number][] | undefined;
  let text = '';
  let done = 0;
  for (let m = candidate.exec(source); m; m = candidate.exec(source)) {
    const at = m.index;
    // <address>, a [label](address) and a "[name]: address" line are Markdown's
    // own forms: the parser ends and decodes those addresses itself.
    const before = source.slice(source.lastIndexOf('\n', at) + 1, at);
    if (source[at - 1] === '<' || /\]\([ \t]*$/.test(before) || /^[ \t>]*\[[^\]]*\]:[ \t]*$/.test(before)) {
      candidate.lastIndex = at + 4;
      continue;
    }
    // Markdown that starts right against an address is not part of it.
    let url = m[0].split(/\]\(|\]\[|`/, 1)[0];
    if (url.includes('|') && (inTables ??= tables(source)).some(([from, to]) => at >= from && at < to)) url = url.split('|', 1)[0];
    // Nor are the closing marks after it.
    const marks = underscoreOpen(source.slice(0, at + 1)) ? '*~_' : '*~';
    for (let last = ''; last !== url;) {
      last = url;
      let end = url.length;
      while (end > 0 && marks.includes(url[end - 1])) end--;
      url = trimEnd(url.slice(0, end));
    }
    candidate.lastIndex = at + (url.length || m[0].length);
    if (!url) continue;
    const tail = /[\p{L}\p{N}]$/u.test(url) ? 'a' : '/';
    text += `${source.slice(done, at)}h\uE000${urls.push(url) - 1}\uE001${tail}`;
    done = at + url.length;
  }
  text += source.slice(done);
  const restore = (s: string) => urls.length
    ? s.replace(/h\uE000(\d+)\uE001[a/]/g, (all, i: string) => urls[Number(i)] ?? all) : s;
  return { text, restore };
}

/** A link the browser can open without running anything; a relative one has
 * nowhere to go (nor does it in the app). */
const opens = (href: string) => {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1].toLowerCase();
  return !!scheme && !['javascript', 'data', 'vbscript'].includes(scheme);
};

export function markdownRuns(source: string, attachments?: boolean): Run[] {
  // As in the app, text the parser cannot take is shown as written.
  try {
    return parseRuns(source, attachments);
  } catch {
    return [{ text: source }];
  }
}

function parseRuns(source: string, attachments?: boolean): Run[] {
  const { text, restore } = protect(source.replace(/\r\n?/g, '\n'));
  const tree = parse(text);
  const definitions = new Map<string, string>();
  const runs: Run[] = [];
  const push = (value: string, style: Style = {}) => {
    if (!value) return;
    const last = runs[runs.length - 1];
    if (last && (['soft', 'strong', 'em', 'del', 'code', 'href', 'inLink'] as const).every((k) => last[k] === style[k])) last.text += value;
    else runs.push({ ...style, text: value });
  };
  // The lists and quotes around the current line, outermost first. A list
  // marker is written once; a quote's mark on each of its lines.
  const around: { mark: string; list?: boolean; written?: boolean }[] = [];
  // A line broken inside a quote carries the quote's mark too.
  const breakLine = (style: Style, soft: boolean) => {
    push('\n', soft ? { ...style, soft } : style);
    push('▏ '.repeat(around.filter((level) => !level.list).length), { href: style.href, inLink: style.inLink });
  };
  const startLine = () => {
    const last = runs[runs.length - 1];
    if (last && !last.text.endsWith('\n')) push('\n');
    // Written innermost first, as the app does.
    let inner = 0;
    let prefix = '';
    for (let i = around.length - 1; i >= 0; i--) {
      const level = around[i];
      if (!level.written) prefix += (level.list ? '\u00a0\u00a0'.repeat(inner) : '') + level.mark;
      if (level.list) { inner++; level.written = true; }
    }
    push(prefix);
  };

  const walk = (node: Node, style: Style): void => {
    const children = (s: Style = style) => { if ('children' in node) for (const c of node.children) walk(c as Node, s); };
    switch (node.type) {
      case 'paragraph': case 'tableCell': startLine(); return children();
      case 'heading': startLine(); return children({ ...style, strong: true });
      case 'blockquote': around.push({ mark: '▏ ' }); children(); around.pop(); return;
      case 'list':
        node.children.forEach((item, i) => {
          around.push({ mark: node.ordered ? `${(node.start ?? 1) + i}. ` : '• ', list: true });
          walk(item, style);
          around.pop();
        });
        return;
      case 'code': startLine(); push(restore(node.value), { code: true }); push('\n', { code: true }); return;
      case 'thematicBreak': startLine(); push('⸻'); return;
      case 'html':
        // A whole block of HTML is its own line; inline HTML sits in its paragraph.
        if (block.has(node)) startLine();
        push(restore(node.value), style);
        return;
      case 'text':
        restore(node.value).split(/[ \t]*\n[ \t]*/).forEach((part, i) => {
          // A kept line break is marked, so a message body adds no gap at it.
          if (i && KEEP_LINE_BREAKS) breakLine(style, true);
          else if (i) push(' ', style);
          push(part, style);
        });
        return;
      case 'inlineCode': push(restore(node.value).replace(/\n/g, ' '), { ...style, code: true }); return;
      case 'break': breakLine(style, false); return;
      case 'strong': return children({ ...style, strong: true });
      case 'emphasis': return children({ ...style, em: true });
      case 'delete': return children({ ...style, del: true });
      case 'image': case 'imageReference': push(restore(node.alt ?? ''), style); return;
      case 'link': case 'linkReference': {
        const url = node.type === 'link' ? restore(node.url) : definitions.get(node.identifier) ?? '';
        return children({ ...style, inLink: true, href: opens(url) && !(attachments && /^attachment:/i.test(url)) ? url : undefined });
      }
      // Cells past the header's columns are not shown.
      case 'table':
        for (const row of node.children) for (const cell of row.children.slice(0, node.children[0].children.length)) walk(cell, style);
        return;
      default: return children();
    }
  };

  // Which HTML nodes are blocks of their own, and where reference links point.
  const block = new Set<object>();
  const survey = (node: Node) => {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, restore(node.url));
    if (!('children' in node)) return;
    for (const child of node.children as Node[]) {
      if (child.type === 'html' && ['root', 'blockquote', 'listItem'].includes(node.type)) block.add(child);
      survey(child);
    }
  };
  survey(tree);
  walk(tree, {});
  // The app can leave an empty line at the end (after a closing code block);
  // here the bubble ends with the last words, keeping the space above and below
  // them equal.
  // A line of only spaces is empty too.
  for (let last = runs.at(-1); last; last = runs.at(-1)) {
    last.text = last.text.replace(/\n\s*$/, '');
    if (/\S/.test(last.text)) break;
    runs.pop();
  }
  return runs;
}

/** The words as shown, without Markdown marks. */
export const visibleText = (source: string) => markdownRuns(source).map((r) => r.text).join('');

function node(run: Run, text: string, links: boolean): ComponentChildren {
  let out: ComponentChildren = links && !run.inLink ? linkify(text) : text;
  if (run.code) out = <code class="md-code">{out}</code>;
  if (run.del) out = <del>{out}</del>;
  if (run.em) out = <em>{out}</em>;
  if (run.strong) out = <strong>{out}</strong>;
  return links && run.href ? link(run.href, out) : out;
}

/** One link stays one element even when its label changes style part way. */
function inline(runs: Run[], links: boolean): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  for (let i = 0; i < runs.length;) {
    const href = runs[i].href;
    let j = i + 1;
    if (href && links) {
      while (j < runs.length && runs[j].href === href) j++;
      out.push(link(href, runs.slice(i, j).map((r) => node({ ...r, href: undefined }, r.text, false))));
    } else out.push(node(runs[i], runs[i].text, links));
    i = j;
  }
  return out;
}

function lines(runs: Run[]): Run[][] {
  const out: Run[][] = [[]];
  for (const run of runs) {
    if (run.soft) { out[out.length - 1].push(run); continue; }
    run.text.split('\n').forEach((text, i) => {
      if (i) out.push([]);
      if (text) out[out.length - 1].push({ ...run, text });
    });
  }
  return out;
}

/** `spaced` gives each line the message body's gap; `links={false}` is for
 * text inside a button, where the row itself is what gets tapped. */
/** `attachments` reads an attachment:N reference left in the text as its words,
 * not as a link. */
export function Markdown({ text, spaced, links = true, attachments }: { text: string; spaced?: boolean; links?: boolean; attachments?: boolean }) {
  const runs = useMemo(() => markdownRuns(text, attachments), [text, attachments]);
  const split = spaced ? lines(runs) : null;
  if (split && split.length > 1) return <>{split.map((line) => <span class="md-line">{inline(line, links)}</span>)}</>;
  return <>{inline(runs, links)}</>;
}
