import { describe, expect, it } from 'vitest';
import { captionOf } from '../../../src/state/caption';
import { initialState } from '../../../src/state/store';
import type { Availability } from '../../../src/state/types';
import { applyEntry, applyItem, keyOfItem, Model, wantThread } from '../../../src/v2/model';
import { readEntry, readItem } from '../../../src/v2/wire';

const K = keyOfItem({ sender: 'agent:a', item_id: 'it_1' });

function world() {
  const s = initialState();
  const m = new Model();
  applyItem(s, m, readItem({
    item_id: 'it_1', rev: 1, sender: 'agent:a', request_revision: 1, message: { title: 'T' }, files: [], seen: false,
    chat: { available: true, started: true }, rank: { key: 'a' },
  })!);
  wantThread(s, K);
  const base = { item_id: 'it_1', kind: 'reply', request_revision: 1, text: 'x', state: 'active' };
  return {
    mine: (rev: number, delivery?: unknown, id = 'en_1', position = 1) =>
      applyEntry(s, m, readEntry({ ...base, entry_id: id, position, rev, author: 'person', ...(delivery === undefined ? {} : { delivery }) })!),
    reply: (rev: number, to: string, over: object = {}) =>
      applyEntry(s, m, readEntry({ ...base, entry_id: 'en_r', position: 9, rev, author: 'origin', in_reply_to: to, ...over })!),
    text: (availability: Availability = 'listening', id = 'en_1') => {
      const turns = s.threads.get(K)!.turns;
      return captionOf(turns.find((t) => t.id === id)!, turns, availability)?.text ?? null;
    },
  };
}

const SERVED = { delivered: true, acted: false };
const NOT = { ...SERVED, outcome: 'not_handed' };

describe('the caption under a chat turn the person sent', () => {
  it.each<[unknown, string | null]>([
    [{ ...SERVED, ack2_expected: true, listener_received: true }, 'Sending…'],
    [{ ...NOT, agent_acted: true }, 'Delivered'],
    [{ ...NOT, ack2_expected: false, listener_received: true }, 'Not delivered'],
    [{ ...SERVED, ack2_expected: false, legacy_caption: true }, 'Sending…'],
    [{ ...SERVED, receipt_expected: false, agent_seen: true }, 'Delivered'],
    [{ ...SERVED, ack2_expected: 'false', listener_received: true }, 'Sending…'],
    [{ ...SERVED, agent_seen: 'yes', agent_acted: 1, legacy_caption: 1 }, 'Sending…'],
  ])('%j reads %s', (delivery, want) => {
    const w = world();
    w.mine(2, delivery);
    expect(w.text()).toBe(want);
  });

  it.each<[Availability, unknown, string | null]>([
    ['gone', { ...SERVED, ack2_expected: false, listener_received: true }, 'Delivered'],
    ['gone', NOT, 'No one will get this'],
    ['gone', { ...SERVED, receipt_expected: false }, null],
  ])('with the agent %s, %j reads %s', (availability, delivery, want) => {
    const w = world();
    w.mine(2, delivery);
    expect(w.text(availability)).toBe(want);
  });

  it('a reply to the turn wins over not_handed, whichever arrives first, until it is withdrawn', () => {
    for (const first of ['turn', 'reply']) {
      const w = world();
      if (first === 'turn') w.mine(2, NOT);
      w.reply(3, 'en_1');
      if (first === 'reply') w.mine(2, NOT);
      expect(w.text()).toBe('Delivered');
      w.reply(5, 'en_1', { state: 'withdrawn' });
      expect(w.text()).toBe('Not delivered');
      w.reply(4, 'en_1');
      expect(w.text()).toBe('Not delivered');
    }
    const w = world();
    w.mine(2, SERVED);
    w.reply(3, 'en_1', { state: 'retracted' });
    expect(w.text()).toBe('Sending…');
  });

  it('a reply to the turn wins over a conversation that is gone', () => {
    const w = world();
    w.mine(2, SERVED);
    w.reply(3, 'en_1');
    expect([w.text('gone'), w.text('unsupported')]).toEqual(['Delivered', 'Delivered']);
  });

  it('a reply to another turn, or by someone else, is not evidence', () => {
    const w = world();
    w.mine(2, SERVED);
    w.mine(3, SERVED, 'en_2', 2);
    w.reply(4, 'en_2');
    expect([w.text(), w.text('listening', 'en_2')]).toEqual(['Sending…', 'Delivered']);
    w.reply(5, 'en_1', { author: 'person' });
    expect(w.text()).toBe('Sending…');
    w.reply(6, 'en_1', { author: 'server' });
    expect(w.text()).toBe('Sending…');
  });

  it('follows the newest rev; a stale one changes nothing', () => {
    const w = world();
    const HANDED = { ...SERVED, outcome: 'handed' };
    for (const [rev, delivery, want] of [
      [2, SERVED, 'Sending…'], [4, NOT, 'Not delivered'], [3, SERVED, 'Not delivered'], [6, HANDED, 'Delivered'],
      [5, NOT, 'Delivered'], [6, NOT, 'Delivered'], [8, NOT, 'Not delivered'], [9, { ...SERVED, legacy_caption: true }, 'Delivered'],
      [10, undefined, 'Sent'],
    ] as const) {
      w.mine(rev, delivery);
      expect(w.text()).toBe(want);
    }
  });
});
