import type { ComponentChildren } from 'preact';

// Cases and rule: shared with the iPhone/iPad app (auto-link-cases).
export const CANDIDATE = /https?:\/\/[^\s<>]*/gi;

function count(s: string, c: string) {
  let n = 0;
  for (const x of s) if (x === c) n++;
  return n;
}

/** Drops trailing punctuation and unbalanced closers; what is left is the address as sent. */
export function trimEnd(url: string): string {
  // Counted once, so a long run of closers stays linear.
  let round = count(url, ')') - count(url, '(');
  let square = count(url, ']') - count(url, '[');
  let end = url.length;
  for (; end > 0; end--) {
    const last = url[end - 1];
    if (last === ')' && round > 0) round--;
    else if (last === ']' && square > 0) square--;
    else if (!'.,;:!?\'"\u201d\u2019'.includes(last)) break;
  }
  return url.slice(0, end);
}

export function hasHost(url: string): boolean {
  const host = url.slice(url.indexOf('//') + 2);
  return host !== '' && !'/?#'.includes(host[0]);
}

export const link = (href: string, children: ComponentChildren) =>
  <a class="auto-link" href={href} target="_blank" rel="noopener">{children}</a>;

/** The text with every http/https address as a link; the text itself is unchanged. */
export function linkify(text: string): ComponentChildren {
  const out: ComponentChildren[] = [];
  let at = 0;
  for (const m of text.matchAll(CANDIDATE)) {
    const url = trimEnd(m[0]);
    if (!hasHost(url)) continue;
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push(link(url, url));
    at = m.index + url.length;
  }
  if (at === 0) return text;
  if (at < text.length) out.push(text.slice(at));
  return out;
}
