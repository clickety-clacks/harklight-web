import { Markdown } from './Markdown';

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

/** The digest card's preview: the same formatting as messages, with no links
 * inside what is itself a button. */
export function DigestMarkdown({ text }: { text: string }) {
  // A four-line card needs only a bounded preview, before any Markdown work.
  let end = Math.min(text.length, 8192);
  const last = text.charCodeAt(end - 1);
  // A high surrogate at the cut would leave half of a Unicode code point.
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return <Markdown text={text.slice(0, end)} links={false} />;
}
