// @vitest-environment jsdom
import { render } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { DigestMarkdown, withoutDigestLabel } from '../../src/ui/DigestMarkdown';
import { FyiSummary, fyiItems } from '../../src/ui/FyiList';
import { initialState } from '../../src/state/store';
import { applyItem, Model } from '../../src/v2/model';
import { readItem } from '../../src/v2/wire';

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
  [{}, {}, []],
  [{ message_kind: 'blocker' }, {}, ['Blocker']],
  [{}, { level: 'high' }, ['High priority']],
  [{ message_kind: 'blocker' }, { level: 'now' }, ['Blocker', 'Urgent']],
  [{ alarm: true, message_kind: 'blocker' }, { level: 'now' }, ['Blocker', 'Alarm']],
])('shows the strongest included importance without changing the header', (message, rank, expected) => {
  const s = initialState(); const model = new Model();
  for (const [index, fields, priority] of [[0, message, rank], [1, {}, { level: 'low' }]] as const) {
    applyItem(s, model, readItem({ item_id: `item-${index}`, sender: 'agent:fixture', request_revision: 1, rev: 1,
      message: { message_type: 'fyi', title: 'Update', ...fields }, chat: { available: false }, rank: { key: String(index), ...priority } })!);
  }
  render(<FyiSummary tab="inbox" items={fyiItems(s, 'inbox')} incomplete={false} open={() => {}} />, root);
  expect(root.querySelector('.fyi-summary-title')?.textContent).toBe('FYI digest · 2 unseen');
  expect([...root.querySelectorAll('.fyi-marker > span[aria-hidden]')].map(n => n.textContent)).toEqual(expected);
  expect([...root.querySelectorAll('.fyi-importance svg')].every(n => n.getAttribute('aria-hidden') === 'true')).toBe(true);
});

it('keeps the Replied header and card action', () => {
  let opened = false;
  render(<FyiSummary tab="replied" items={[]} incomplete={false} open={() => { opened = true; }} />, root);
  expect(root.querySelector('.fyi-summary-title')?.textContent).toBe('Seen FYIs');
  root.querySelector('button')!.click();
  expect(opened).toBe(true);
});

it('leaves fallback titles plain and strips body labels before counting preview lines', () => {
  const s = initialState(); const model = new Model();
  const wire = { item_id: 'title-only', sender: 'agent:fixture', request_revision: 1, rev: 1,
    message: { message_type: 'fyi', title: '**Highlights:** a literal title' }, chat: { available: false }, rank: { key: 'a' } };
  applyItem(s, model, readItem(wire)!);
  const card = () => <FyiSummary tab="inbox" items={fyiItems(s, 'inbox')} incomplete={false} open={() => {}} />;
  render(card(), root);
  expect(root.querySelector('.fyi-preview')?.textContent).toBe('**Highlights:** a literal title');
  expect(root.querySelector('strong')).toBeNull();
  applyItem(s, model, readItem({ ...wire, rev: 2, message: { ...wire.message, body: 'FYI Digest:\nFirst\nSecond\nThird\nFourth' } })!);
  render(card(), root);
  expect(root.querySelector('.fyi-preview')?.textContent).toBe('FirstSecondThirdFourth');
  expect(root.querySelectorAll('.fyi-preview br')).toHaveLength(3);
});

it('renders an unfinished escaped link quickly and literally', () => {
  const input = '[label](' + String.fromCharCode(92).repeat(40) + 'x';
  const start = performance.now();
  render(<DigestMarkdown text={input} />, root);
  expect(performance.now() - start).toBeLessThan(50);
  expect(root.textContent).toBe(input);
  expect(root.querySelector('a')).toBeNull();
});

it('rejects a long non-label prefix without backtracking', () => {
  const input = 'Summary' + ' '.repeat(50000) + 'of project';
  const start = performance.now();
  expect(withoutDigestLabel(input)).toBe(input);
  expect(performance.now() - start).toBeLessThan(50);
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
