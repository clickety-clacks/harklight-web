import { expect, it } from 'vitest';
import { entries, progressRows } from '../../../src/state/inbox';
import { hasUnread, initialState } from '../../../src/state/store';
import { applyItem, Model, viewOf } from '../../../src/v2/model';
import { readItem, readMe } from '../../../src/v2/wire';
import { fyiItems } from '../../../src/ui/FyiList';

const raw = { item_id: 'progress', sender: 'agent:fixture', request_revision: 3, rev: 1,
  message: { message_type: 'fyi', progress: {}, title: 'Building' },
  chat: { available: true, unread_replies: 1, last_origin_reply: 'reply' }, rank: { key: 'a' } };

it('decodes only explicit dismissal and capability booleans, preserving other fields', () => {
  for (const value of [undefined, false, 'true', true]) {
    const item = readItem({ ...raw, progress_dismissed: value })!;
    expect(item.progress_dismissed).toBe(value === true);
    expect(item.request_revision).toBe(3);
    expect(item.chat.available).toBe(true);
    expect(readMe({ limits: {}, features: { progress_dismissal: value } })?.progressDismissal).toBe(value === true);
  }
});

it('filters Progress items while retaining reply rows, unread and detail; a newer change returns the same item once', () => {
  const s = initialState(); const model = new Model();
  applyItem(s, model, readItem({ ...raw, progress_dismissed: true })!);
  s.view = viewOf(s);
  const key = [...s.messages.keys()][0];
  for (const tab of ['inbox', 'replied'] as const) {
    for (const groupFyi of [true, false]) {
      const list = entries(s, tab, groupFyi);
      expect(list.filter((e) => e.type === 'message')).toEqual([]);
      expect(list.filter((e) => e.type === 'reply')).toHaveLength(tab === 'inbox' ? 1 : 0);
    }
    expect(fyiItems(s, tab)).toEqual([]);
  }
  expect(hasUnread(s, key)).toBe(true);
  expect(s.messages.get(key)?.revision).toBe(3);
  applyItem(s, model, readItem({ ...raw, rev: 2, request_revision: 4, progress_dismissed: false })!);
  s.view = viewOf(s);
  expect(fyiItems(s, 'inbox')).toHaveLength(0);
  expect(progressRows(s, 'inbox')).toHaveLength(1);
  expect(s.messages.size).toBe(1);
  expect(hasUnread(s, key)).toBe(true);
});

it('hides answered Progress in Replied but ignores dismissal on non-Progress', () => {
  const s = initialState(); const model = new Model();
  applyItem(s, model, readItem({ ...raw, progress_dismissed: true, terminal: { state: 'answered', at_ms: 1 } })!);
  expect(entries(s, 'replied')).toEqual([]);
  applyItem(s, model, readItem({ ...raw, rev: 2, progress_dismissed: true, message: { message_type: 'request' } })!);
  expect(entries(s, 'inbox')).toHaveLength(1);
});
