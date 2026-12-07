// @vitest-environment jsdom
import { render } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { DigestMarkdown, withoutDigestLabel } from '../../src/ui/DigestMarkdown';

const root = document.createElement('div');
afterEach(() => render(null, root));

it.each([
  ['FYI Digest:\n1. **Usage limit hit** on the account', '1. **Usage limit hit** on the account'],
  ['**FYI Digest:** Usage limit hit', 'Usage limit hit'],
  ['## Highlights\n- Build shipped', '- Build shipped'],
  ['**Highlights:**\n- Build shipped', '- Build shipped'],
  [' \n### __ summary __ : All done', 'All done'],
  ['Summary of the build passed', 'Summary of the build passed'],
  ['Digest fixes landed', 'Digest fixes landed'],
  ['Highlights:', 'Highlights:'],
  ['Highlights', 'Highlights'],
  ['First highlight\nSummary: keep this', 'First highlight\nSummary: keep this'],
])('strips only a leading model label: %s', (input, expected) => {
  expect(withoutDigestLabel(input)).toBe(expected);
});

it('renders paragraphs, line breaks and bullet/numbered lists inside a button', () => {
  render(<button><DigestMarkdown text={'First line\nSecond line\n\n- First bullet\n* Second bullet\n\n3. Third\n4. Fourth'} /></button>, root);
  expect(root.querySelectorAll('.digest-paragraph')).toHaveLength(1);
  expect(root.querySelectorAll('br')).toHaveLength(1);
  expect(root.querySelectorAll('[role=list]')).toHaveLength(2);
  expect(root.querySelectorAll('[role=listitem]')).toHaveLength(4);
  expect(root.querySelectorAll('.digest-list-marker')[2].textContent).toBe('3.');
});

it('renders emphasis and code, with link labels as non-interactive text', () => {
  render(<DigestMarkdown text={'**Bold with _italic_** and *emphasis* and __strong__. `**literal**` [**Read this**](https://example.com)'} />, root);
  expect(root.querySelectorAll('strong')).toHaveLength(3);
  expect(root.querySelectorAll('em')).toHaveLength(2);
  expect(root.querySelector('code')?.textContent).toBe('**literal**');
  expect(root.querySelectorAll('a, button, input')).toHaveLength(0);
  expect(root.textContent).toContain('Read this');
  expect(root.textContent).not.toContain('https://');
});

it('leaves HTML-looking input literal and never creates HTML from the text', () => {
  const text = '<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n<a href="x">HTML link</a> &lt;b&gt;';
  render(<DigestMarkdown text={text} />, root);
  expect(root.querySelectorAll('script, img, a, b')).toHaveLength(0);
  expect(root.textContent).toContain('<script>alert(1)</script>');
  expect(root.textContent).toContain('<img src=x onerror=alert(1)>');
  expect(root.textContent).toContain('&lt;b&gt;');
});

it('keeps escaped formatting and incomplete Markdown as text', () => {
  render(<DigestMarkdown text={'\\*literal\\* and **unfinished and `unfinished'} />, root);
  expect(root.querySelectorAll('strong, em, code')).toHaveLength(0);
  expect(root.textContent).toBe('*literal* and **unfinished and `unfinished');
});

it.each([
  ['[label](unfinished', '[label](unfinished'],
  ['[label', '[label'],
  ['[label] is text', '[label] is text'],
  ['[label](url\\)still-open', '[label](url\\)still-open'],
  ['[label](https://example.com/path(a)) after', 'label after'],
  ['[**label**](url\\)escaped) after', 'label after'],
])('handles complete and malformed links without dropping text: %s', (text, expected) => {
  render(<DigestMarkdown text={text} />, root);
  expect(root.textContent).toBe(expected);
  expect(root.querySelector('a')).toBeNull();
});

it.each([
  ['[x](' + 'a'.repeat(8186) + ')' + '😀', 'x'],
  ['a'.repeat(8191) + '😀', 'a'.repeat(8191)],
  ['[x](' + 'a'.repeat(8185) + ')' + '😀', 'x😀'],
])('keeps complete Unicode code points at the preview boundary (%#)', (text, expected) => {
  render(<DigestMarkdown text={text} />, root);
  const output = root.textContent!;
  const hasLoneSurrogate = [...output].some((char) => {
    const point = char.codePointAt(0)!;
    return point >= 0xd800 && point <= 0xdfff;
  });
  expect(hasLoneSurrogate).toBe(false);
  expect(output).toBe(expected);
});
