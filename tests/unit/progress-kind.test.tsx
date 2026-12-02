// @vitest-environment jsdom
import { render } from 'preact';
import { afterEach, expect, it } from 'vitest';
import { messageKind, isFyi, isProgress, supportsProgressWrites } from '../../src/state/message';
import { fyiTab } from '../../src/state/inbox';
import { initialState } from '../../src/state/store';
import { applyItem, Model } from '../../src/v2/model';
import { readItem } from '../../src/v2/wire';
import { FyiList, FyiSummary, fyiItems, fyiSeenSnapshot } from '../../src/ui/FyiList';
import type { JsonObject } from '../../src/state/types';
import type { ClientSession } from '../../src/client';

const root = document.createElement('div');
afterEach(() => render(null, root));
it.each<JsonObject>([
  { message_type: 'fyi', progress: { percent: 30 } },
  { message_type: 'fyi', progress: null },
  { message_type: 'request', progress: 'invalid' },
  { progress: {} },
])('classifies every marked payload as Progress, never FYI: %j', payload => {
  expect(messageKind(payload)).toBe('progress');
  expect(isProgress(payload)).toBe(true);
  expect(isFyi(payload)).toBe(false);
  expect(supportsProgressWrites(payload)).toBe(payload.message_type === 'fyi');
});
it('retains ordinary kinds and legacy Seen descriptors', () => {
  expect(messageKind({ message_type: 'request' })).toBe('request');
  expect(messageKind({ message_type: 'fyi' })).toBe('fyi');
  expect(messageKind({ answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'seen', kind: 'value', value: 'seen' }] } })).toBe('fyi');
});
it('constructs FYI digest, both sorts and Mark All from FYI kinds alone', () => {
  const state = initialState(); const model = new Model();
  for (const [id, message] of [
    ['ordinary', { message_type: 'fyi', body: 'Ordinary news' }],
    ['progress', { message_type: 'fyi', progress: {}, alarm: true, message_kind: 'blocker' }],
    ['malformed', { message_type: 'request', progress: null, alarm: true }],
  ] as const) applyItem(state, model, readItem({ item_id: id, sender: 'agent:fixture', rev: 1, request_revision: 1,
    message: { title: id, ...message }, chat: { available: false }, rank: { key: id } })!);
  for (const [key, message] of state.messages) if (isProgress(message.payload)) expect(fyiTab(state, key)).toBeNull();
  const items = fyiItems(state, 'inbox');
  expect(items.map(i => i.message.v2?.item_id)).toEqual(['ordinary']);
  expect(fyiItems(state, 'replied')).toEqual([]);
  expect(fyiSeenSnapshot(items).map(i => i.message.v2?.item_id)).toEqual(['ordinary']);
  render(<FyiSummary tab="inbox" items={items} incomplete={false} open={() => {}} />, root);
  expect(root.querySelector('.fyi-count')?.textContent).toBe('1 unseen');
  expect(root.querySelector('.fyi-importance')).toBeNull();
  expect(root.querySelector('.fyi-preview')?.textContent).toBe('Ordinary news');
  render(null, root);
  for (const order of ['priority', 'posted'] as const) {
    render(<FyiList tab="inbox" items={items} incomplete={false} session={{} as ClientSession} canWrite={true} active={false}
      memory={{ order, opener: null }} close={() => {}} openMessage={() => {}} />, root);
    expect(root.querySelectorAll('.fyi-item')).toHaveLength(1);
    expect(root.querySelector('.fyi-open')?.textContent).toContain('ordinary');
    expect(root.querySelector('.progress-dismiss')).toBeNull();
    expect(root.textContent).not.toContain('malformed');
    render(null, root);
  }
});
