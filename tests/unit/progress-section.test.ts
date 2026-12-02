// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fyiTab } from '../../src/state/inbox';
import { initialState } from '../../src/state/store';
import { applyItem, Model } from '../../src/v2/model';
import { readItem } from '../../src/v2/wire';
import { fyiItems, fyiSeenSnapshot } from '../../src/ui/FyiList';
import { progressSnapshot } from '../../src/state/progress';

it('excludes every marked Progress state from FYI tabs, badges and Mark All snapshot', () => {
  const s = initialState(); const model = new Model();
  for (const [index, fields] of [ {}, { seen: true }, { terminal: { state: 'expired' } }, { progress_dismissed: true } ].entries()) {
    applyItem(s, model, readItem({ item_id: `p${index}`, sender: 'agent:fixture', rev: 1, request_revision: 1,
      message: { title: 'Progress', message_type: 'fyi', progress: {} }, chat: { available: false }, rank: { key: 'a' }, ...fields })!);
  }
  for (const key of s.messages.keys()) expect(fyiTab(s, key)).toBeNull();
  for (const tab of ['inbox', 'replied'] as const) expect(fyiItems(s, tab)).toEqual([]);
  expect(fyiSeenSnapshot(fyiItems(s, 'inbox'))).toEqual([]);
});

it('reads the native segmented snapshot and leaves malformed Progress unavailable', () => {
  const payload = { message_type: 'fyi', progress: { percent: 45, stage: 'coding', updated_at: '2026-12-02T00:00:00Z', segments: [{ width: 20, stage: 'spec_writing' }, { width: 25, stage: 'coding' }] } };
  expect(progressSnapshot(payload)?.percent).toBe(45);
  expect(progressSnapshot({ ...payload, progress: { ...payload.progress, percent: 50 } })).toBeNull();
  expect(progressSnapshot({ message_type: 'fyi', progress: null })).toBeNull();
});

import { entries, progressRows, progressTab } from '../../src/state/inbox';
it('places all Progress states in their own destinations independent of FYI grouping', () => {
  const s = initialState(); const model = new Model();
  const snapshot = (percent: number) => ({ percent, stage: 'coding', updated_at: '2026-12-02T00:00:00Z', segments: [{ width: percent, stage: 'coding' }] });
  const cases = [
    { id: 'running', percent: 30, seen: false, tab: 'inbox' },
    { id: 'running-seen', percent: 30, seen: true, tab: 'inbox' },
    { id: 'finished', percent: 100, seen: false, tab: 'inbox' },
    { id: 'finished-seen', percent: 100, seen: true, tab: 'replied' },
    { id: 'resolved', percent: 30, terminal: { state: 'cleared' }, tab: 'replied' },
    { id: 'answered', percent: 30, terminal: { state: 'answered' }, tab: 'replied' },
    { id: 'expired', percent: 30, terminal: { state: 'expired' }, tab: 'replied' },
    { id: 'retracted', terminal: { state: 'retracted' }, tab: null },
    { id: 'superseded', terminal: { state: 'superseded' }, tab: null },
    { id: 'dismissed', progress_dismissed: true, tab: null },
    { id: 'malformed-request', type: 'request', tab: 'inbox' },
    { id: 'malformed-no-type', tab: 'inbox' },
  ];
  for (const c of cases) {
    const item = readItem({ item_id: c.id, sender: 'agent:fixture', rev: 1, request_revision: 1, seen: c.seen,
      terminal: c.terminal, progress_dismissed: c.progress_dismissed,
      message: { message_type: c.type, title: c.id, progress: c.percent === undefined ? null : snapshot(c.percent) }, chat: { available: false }, rank: { key: 'a' } })!;
    applyItem(s, model, item);
    const held = [...s.messages.values()].find(m => m.v2?.item_id === c.id)!;
    expect(progressTab(held)).toBe(c.tab);
  }
  for (const grouped of [false, true]) {
    expect(entries(s, 'inbox', grouped).filter(e => e.type === 'progress')).toHaveLength(1);
    expect(entries(s, 'replied', grouped).filter(e => e.type === 'progress')).toHaveLength(1);
    expect(entries(s, 'inbox', grouped).filter(e => e.type === 'retracted')).toHaveLength(1);
  }
  expect(progressRows(s, 'inbox').map(r => r.message.v2?.item_id)).toContain('running-seen');
  expect(fyiItems(s, 'inbox')).toEqual([]);
  expect(fyiItems(s, 'replied')).toEqual([]);
});

it('orders valid updates newest first, breaking ties by sender/item and keeping malformed rows last', () => {
  const s = initialState(); const model = new Model();
  for (const [id, updated_at] of [['older', '2026-12-01T00:00:00Z'], ['z-new', '2026-12-02T00:00:00Z'], ['a-new', '2026-12-02T00:00:00Z'], ['bad', 'not a date']]) {
    applyItem(s, model, readItem({ item_id: id, sender: 'agent:fixture', rev: 1, request_revision: 1,
      message: { progress: { percent: 0, stage: '', updated_at, segments: [] } }, chat: { available: false }, rank: { key: 'a' } })!);
  }
  expect(progressRows(s, 'inbox').map(r => r.message.v2?.item_id)).toEqual(['a-new', 'z-new', 'older', 'bad']);
});

it('keeps ordinary FYIs in the explicit Mark All snapshot beside Progress', () => {
  const s = initialState(); const model = new Model();
  for (const [id, message] of [['real', { message_type: 'fyi' }], ['progress', { message_type: 'fyi', progress: null }]] as const) {
    applyItem(s, model, readItem({ item_id: id, sender: 'agent:fixture', rev: 1, request_revision: 1,
      message, chat: { available: false }, rank: { key: 'a' } })!);
  }
  expect(fyiSeenSnapshot(fyiItems(s, 'inbox')).map(item => item.message.v2?.item_id)).toEqual(['real']);
});
