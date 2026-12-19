import type { ComponentChildren } from 'preact';

// Cases and rule: shared with the iPhone/iPad app (auto-link-cases).
const CANDIDATE = /https?:\/\/[^\s<>]*/gi;

function count(s: string, c: string) {
  let n = 0;
  for (const x of s) if (x === c) n++;
  return n;
}

/** Drops trailing punctuation and unbalanced closers; what is left is the address as sent. */
function trimEnd(url: string): string {
  for (;;) {
    const last = url.slice(-1);
    const drop = '.,;:!?\'"\u201d\u2019'.includes(last)
      || (last === ')' && count(url, ')') > count(url, '('))
      || (last === ']' && count(url, ']') > count(url, '['));
    if (!drop) return url;
    url = url.slice(0, -1);
  }
}

/** The text with every http/https address as a link; the text itself is unchanged. */
export function linkify(text: string): ComponentChildren {
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const m of text.matchAll(CANDIDATE)) {
    const url = trimEnd(m[0]);
    const host = url.slice(url.indexOf('//') + 2);
    if (host === '' || '/?#'.includes(host[0])) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(<a class="auto-link" href={url} target="_blank" rel="noopener">{url}</a>);
    at = m.index + url.length;
  }
  if (at === 0) return text;
  if (at < text.length) out.push(text.slice(at));
  return out;
}
