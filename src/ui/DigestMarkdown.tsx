import type { ComponentChildren } from 'preact';

/** Match the model-added label accepted by the native digest, keeping real highlights. */
export function withoutDigestLabel(text: string): string {
  let i = 0;
  const whitespace = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const horizontal = () => { while (i < text.length && /[^\S\r\n]/.test(text[i])) i++; };
  const markers = () => { while (text[i] === '*' || text[i] === '_') i++; };
  whitespace();
  while (text[i] === '#') i++;
  whitespace(); markers(); whitespace();
  const word = (value: string) => text.slice(i, i + value.length).toLowerCase() === value;
  if (word('fyi')) { i += 3; whitespace(); if (!word('digest')) return text; i += 6; }
  else if (word('digest')) i += 6;
  else if (word('summary')) i += 7;
  else if (word('highlight')) { i += 9; if (text[i]?.toLowerCase() === 's') i++; }
  else return text;
  horizontal(); markers(); horizontal();
  if (text[i] === ':') { i++; markers(); }
  else if (text[i] !== '\n' && text[i] !== '\r') return text;
  whitespace();
  return text.slice(i) || text;
}

/** A small inline Markdown subset. All unmatched content stays a text node. */
function inline(text: string): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  const token = /\\([\\`*_\[\]()])|(`+)([^`]*?)\2|(\*\*|__)(?=\S)([\s\S]*?\S)\4|(\*|_)(?=\S)([^\n]*?\S)\6/y;
  let plain = 0;
  for (let i = 0; i < text.length;) {
    if (text[i] === '[') {
      const labelEnd = text.indexOf(']', i + 1);
      if (labelEnd < 0) break;
      if (text[labelEnd + 1] === '(') {
        let end = labelEnd + 2;
        let depth = 1;
        // Each destination character is consumed once, including escaped ones.
        while (end < text.length && depth) {
          if (text[end] === '\\') { end += Math.min(2, text.length - end); continue; }
          if (text[end] === '(') depth++;
          else if (text[end] === ')') depth--;
          end++;
        }
        // An unfinished link remains literal, including its destination.
        if (depth) break;
        nodes.push(text.slice(plain, i), ...inline(text.slice(i + 1, labelEnd)));
        plain = i = end;
        continue;
      }
    }
    token.lastIndex = i;
    const m = token.exec(text);
    if (!m) { i++; continue; }
    nodes.push(text.slice(plain, i));
    if (m[1]) nodes.push(m[1]);
    else if (m[2]) nodes.push(<code>{m[3]}</code>);
    else if (m[4]) nodes.push(<strong>{inline(m[5])}</strong>);
    else nodes.push(<em>{inline(m[7])}</em>);
    plain = i = token.lastIndex;
  }
  nodes.push(text.slice(plain));
  return nodes;
}

const listLine = (line: string) => /^\s*(?:([-+*])|([0-9]+)[.)])\s+(.+)$/.exec(line);

/** Phrasing elements keep the button valid while exposing paragraphs and lists. */
export function DigestMarkdown({ text }: { text: string }) {
  // A four-line card needs only a bounded preview, before any Markdown work.
  let end = Math.min(text.length, 8192);
  const last = text.charCodeAt(end - 1);
  // A high surrogate at the cut would leave half of a Unicode code point.
  if (last >= 0xd800 && last <= 0xdbff) end--;
  const lines = text.slice(0, end).replace(/\r\n?/g, '\n').split('\n');
  const blocks: ComponentChildren[] = [];
  for (let i = 0; i < lines.length;) {
    if (!lines[i].trim()) { i++; continue; }
    const first = listLine(lines[i]);
    if (first) {
      const ordered = !!first[2];
      const items: ComponentChildren[] = [];
      while (i < lines.length) {
        const item = listLine(lines[i]);
        if (!item || !!item[2] !== ordered) break;
        items.push(<span role="listitem" class="digest-list-item">
          <span class="digest-list-marker" aria-hidden="true">{ordered ? `${item[2]}.` : '•'}</span>
          <span>{inline(item[3])}</span>
        </span>);
        i++;
      }
      blocks.push(<span role="list" class="digest-list">{items}</span>);
    } else {
      const paragraph: ComponentChildren[] = [];
      while (i < lines.length && lines[i].trim() && !listLine(lines[i])) {
        if (paragraph.length) paragraph.push(<br />);
        paragraph.push(...inline(lines[i++].replace(/ {2}$/, '')));
      }
      blocks.push(<span class="digest-paragraph">{paragraph}</span>);
    }
  }
  return <>{blocks}</>;
}
