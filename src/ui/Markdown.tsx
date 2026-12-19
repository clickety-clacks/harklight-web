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

/** Web addresses are set aside while parsing, so `_` and `*` inside them stay
 * as sent. The stand-in starts and ends like the address does (a letter, then a
 * letter or punctuation), so the formatting around it reads the same. */
function protect(source: string) {
  const urls: string[] = [];
  const text = source.replace(CANDIDATE, (found: string, at: number) => {
    // <address> is Markdown's own link form; leave it to the parser.
    if (source[at - 1] === '<') return found;
    const cut = found.indexOf('](');
    let url = cut < 0 ? found : found.slice(0, cut);
    // Closing Markdown marks after an address are not part of it.
    const marks = source[at - 1] === '_' ? '*~`_' : '*~`';
    for (let before = ''; before !== url;) {
      before = url;
      let end = url.length;
      while (end > 0 && marks.includes(url[end - 1])) end--;
      url = trimEnd(url.slice(0, end));
    }
    if (!url) return found;
    const tail = /[\p{L}\p{N}]$/u.test(url) ? 'a' : '/';
    return `h\uE000${urls.push(url) - 1}\uE001${tail}${found.slice(url.length)}`;
  });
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

export function markdownRuns(source: string): Run[] {
  // As in the app, text the parser cannot take is shown as written.
  try {
    return parseRuns(source);
  } catch {
    return [{ text: source }];
  }
}

function parseRuns(source: string): Run[] {
  const { text, restore } = protect(source.replace(/\r\n?/g, '\n'));
  const tree = fromMarkdown(text, {
    extensions: [gfmStrikethrough(), gfmTable()],
    mdastExtensions: [gfmStrikethroughFromMarkdown(), gfmTableFromMarkdown()],
  });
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
        return children({ ...style, inLink: true, href: opens(url) ? url : undefined });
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
  // The app leaves an empty line after a closing code block; here the bubble
  // ends with the code, keeping the space above and below it equal.
  const last = runs[runs.length - 1];
  if (last?.code && last.text.endsWith('\n')) last.text = last.text.slice(0, -1);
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
export function Markdown({ text, spaced, links = true }: { text: string; spaced?: boolean; links?: boolean }) {
  const runs = useMemo(() => markdownRuns(text), [text]);
  const split = spaced ? lines(runs) : null;
  if (split && split.length > 1) return <>{split.map((line) => <span class="md-line">{inline(line, links)}</span>)}</>;
  return <>{inline(runs, links)}</>;
}
