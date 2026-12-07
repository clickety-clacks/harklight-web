import { describe, expect, it } from 'vitest';
import { answeredText } from '../../../src/state/message';
import type { HeldMessage, Terminal, V2Item } from '../../../src/state/types';

function v2(over: Partial<V2Item> = {}): V2Item {
  return {
    item_id: 'it_1',
    rev: 1,
    rankKey: 'a',
    score: null,
    seen: true,
    readPosition: null,
    lastOriginReply: null,
    availability: 'listening',
    as: null,
    unreadReplies: null,
    section: null,
    group: null,
    replyGroup: null,
    replyRankKey: null,
    thread: null,
    level: null,
    replyScore: null,
    replyLevel: null,
    ...over,
  };
}

function msg(terminal: Terminal | null, item: Partial<V2Item> = {}, chat = true): HeldMessage {
  return { sender_id: 'agent:a', message_id: 'it_1', payload: {}, revision: 1, acceptedSeq: 1, terminal, files: [], firstFiles: [], chat, v2: v2(item) };
}

describe('client API v2 answered card: the kind alone decides', () => {
  const ui1 = { schema: 'attention-client.ui/1' };
  const answered = (outcome: Terminal['outcome'], payload: Record<string, unknown> = {}) =>
    ({ ...msg({ state: 'answered', seq: 2, retracted: false, outcome }), payload } as HeldMessage);
  it('shows reply text, the choice label, and nothing for Seen or no comment', () => {
    expect(answeredText(answered({ kind: 'reply', text: 'approve' }, { answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'a', label: 'Approve', kind: 'value', value: 'approve' }] } }), null)).toBe('approve');
    expect(answeredText(answered({ kind: 'choice', choice: { id: 'a', label: 'Approve' } }), null)).toBe('Approve');
    expect(answeredText(answered({ kind: 'seen' }), 'x')).toBeNull();
    expect(answeredText(answered({ kind: 'no_comment' }), 'x')).toBeNull();
  });
  it('never shows a custom form result of any JSON type as the answer', () => {
    for (const value of [null, 0, false, '', { cover: 'B' }, [1, 2]]) {
      expect(answeredText(answered({ kind: 'result', value: value as never }, { answer_ui: ui1 }), null)).toBeNull();
    }
    // This tab's own answer shows its form summary.
    expect(answeredText(answered({ kind: 'result', value: { cover: 'B' } }, { answer_ui: ui1 }), 'Use cover B')).toBe('Use cover B');
  });
});
