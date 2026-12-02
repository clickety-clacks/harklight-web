import { Store } from '../../src/state/store';
import { applyEntry, applyItem, Model, viewOf, wantThread } from '../../src/v2/model';
import type { Item } from '../../src/v2/wire';

/** Same overlapping buckets as the manual 1,000-message audit workload. */
export function largeAccount(now: number) {
  const store = new Store();
  const model = new Model();
  model.personId = 'example-reader';
  const items: Item[] = Array.from({ length: 1000 }, (_, i): Item => {
    const bucket = i % 10;
    const fyi = bucket === 4 || bucket === 5;
    const at = now - (1000 - i) * 1_800_000;
    const reply = `reply-${i}`;
    return {
      item_id: `audit-${i}`, rev: i + 1, sender: `example:team-${i % 12}`, request_revision: 1,
      message: {
        title: `Audit message ${i}`, display_name: `Project team ${i % 12}`, created_at: at,
        body: 'Review the release checklist and confirm the next milestone. ' + 'Supporting context. '.repeat(i % 4),
        message_type: fyi ? 'fyi' : 'request',
        answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: fyi ? 'seen' : 'ok', label: fyi ? 'Seen' : 'Approve', kind: 'value', value: fyi ? { acknowledgment: 'seen' } : 'ok' }] },
        ...(bucket === 5 ? { progress: { percent: 40, stage: 'Reviewing', updated_at: new Date(at).toISOString(), segments: [{ stage: 'Reviewing', width: 40 }] } } : {}),
      },
      created_at_ms: at, files: [], seen: false,
      chat: { available: !fyi, started: bucket === 6 || bucket === 7,
        last_origin_reply: bucket === 6 || bucket === 7 ? reply : null,
        read_position: bucket === 7 ? reply : null, unread_replies: bucket === 6 ? 1 : 0,
        ...(bucket === 6 ? { reply_rank_key: `0:${String(1000 - i).padStart(4, '0')}` } : {}) },
      rank: { key: `${bucket === 8 ? '1' : '0'}:${String(1000 - i).padStart(4, '0')}`, section: bucket === 8 ? 'resolved' : 'current', group: 'common', level: i % 17 === 0 ? 'high' : 'normal' },
      terminal: bucket === 9 ? { state: 'retracted', at_ms: at } : bucket === 8 ? { state: 'answered', at_ms: at, answer: { kind: 'reply', text: 'Approved' } } : null,
      ...(bucket === 3 ? { shared: { shared_id: `shared-${i}`, chat_writable: true, can_answer: true, answer_policy: { kind: 'first' as const }, answers: [],
        members: [{ person: { kind: 'person' as const, id: 'example-reader', display_name: 'Example Reader' }, seen_revision: null, seen_at_ms: null }] } } : {}),
    };
  });
  store.update(s => {
    s.loaded = true; s.connection = 'connected'; s.progressDismissal = true;
    for (const item of items) {
      applyItem(s, model, item);
      const bucket = Number(item.item_id.slice(6)) % 10;
      if (bucket !== 6 && bucket !== 7) continue;
      wantThread(s, model.keyFor(item.item_id)!);
      for (const position of [1, 2]) applyEntry(s, model, {
        entry_id: position === 1 ? `question-${item.item_id}` : item.chat.last_origin_reply!, item_id: item.item_id,
        rev: position, position, kind: 'reply', author: position === 1 ? 'person' : 'origin',
        at_ms: item.created_at_ms!, request_revision: 1, text: position === 1 ? 'Please check the plan' : 'The plan is ready for review.',
      });
    }
    s.view = viewOf(s);
  });
  return { store, model, items };
}
