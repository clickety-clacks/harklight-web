import { describe, expect, it } from 'vitest';
import { entries } from '../../src/state/inbox';
import { initialState } from '../../src/state/store';
import { applyEntry, applyItem, Model, viewOf, wantThread } from '../../src/v2/model';
import type { Item } from '../../src/v2/wire';

function item(id: string, rank: Item['rank'], over: Partial<Item> = {}): Item {
  return {
    item_id: id,
    rev: 1,
    sender: 'agent:a',
    request_revision: 1,
    message: { title: id, display_name: 'Agent A', message_type: 'request' },
    files: [],
    seen: false,
    chat: { available: true, started: false },
    terminal: null,
    rank,
    ...over,
  };
}

const label = (x: ReturnType<typeof entries>[number]) =>
  x.type === 'heading' ? `#${x.title}` : 'key' in x ? `${x.type}:${x.key.split('\u0000')[1]}` : x.type;

describe('inbox from the items’ rank', () => {
  it('sorts the full projection by known posting times and keeps Priority order for ties and unknowns', () => {
    const s = initialState();
    const model = new Model();
    const rank = (key: string) => ({ key, section: 'current' as const, group: 'common' as const });
    applyItem(s, model, item('older', rank('a'), { created_at_ms: 20, thread: 'one' }));
    applyItem(s, model, item('newer', rank('b'), { created_at_ms: 30, thread: 'one' }));
    applyItem(s, model, item('tie', rank('c'), { message: { title: 'tie', created_at: 30 } }));
    applyItem(s, model, item('unknown', rank('d'), {
      chat: { available: true, started: true, last_origin_reply: 'reply-1', unread_replies: 1, reply_rank_key: 'e' },
    }));
    applyItem(s, model, item('history', { key: 'f', section: 'resolved' }, {
      created_at_ms: 40, terminal: { state: 'answered', at_ms: 90 },
    }));
    wantThread(s, model.keyFor('unknown')!);
    applyEntry(s, model, { entry_id: 'reply-1', item_id: 'unknown', rev: 1, position: 1,
      kind: 'reply', author: 'origin', request_revision: 1, at_ms: 50 });
    s.view = viewOf(s);
    expect(entries(s, 'inbox').map(label)).toEqual(['message:older', 'message:newer', 'message:tie', 'message:unknown',
      'reply:unknown', '#History', 'message:history']);
    expect(entries(s, 'inbox', false, 'posted').map(label)).toEqual(['reply:unknown', 'message:history',
      'message:newer', 'message:tie', 'message:older', 'message:unknown']);
  });
});
