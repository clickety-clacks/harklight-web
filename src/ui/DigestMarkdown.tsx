import type { ComponentChildren } from 'preact';

/** Match the model-added label accepted by the native digest, keeping real highlights. */
export function withoutDigestLabel(text: string): string {
  const rest = text.replace(/^\s*(?:#+\s*)?[*_]*\s*(?:fyi\s*digest|digest|highlights?|summary)\s*[*_]*\s*(?::[*_]*|(?=\n))\s*/i, '');
  return rest || text;
}

/** A small inline Markdown subset. All unmatched content stays a text node. */
function inline(text: string): ComponentChildren[] {
  const nodes: ComponentChildren[] = [];
  const token = /\\([\\`*_\[\]()])|(`+)([^`]*?)\2|\[([^\]\n]+)\]\((?:\\.|[^)\n])*\)|(\*\*|__)(?=\S)([\s\S]*?\S)\5|(\*|_)(?=\S)([^\n]*?\S)\7/g;
  let at = 0;
  for (const m of text.matchAll(token)) {
    nodes.push(text.slice(at, m.index));
    if (m[1]) nodes.push(m[1]);
    else if (m[2]) nodes.push(<code>{m[3]}</code>);
    // Links are deliberately just their labels: the card is the only button.
    else if (m[4]) nodes.push(...inline(m[4]));
    else if (m[5]) nodes.push(<strong>{inline(m[6])}</strong>);
    else nodes.push(<em>{inline(m[8])}</em>);
    at = m.index + m[0].length;
  }
  nodes.push(text.slice(at));
  return nodes;
}

const listLine = (line: string) => /^\s*(?:([-+*])|([0-9]+)[.)])\s+(.+)$/.exec(line);

/** Phrasing elements keep the button valid while exposing paragraphs and lists. */
export function DigestMarkdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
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
