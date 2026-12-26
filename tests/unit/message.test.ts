import { describe, expect, it } from 'vitest';
import { answerForm, belongsToReplied } from '../../src/state/message';
import type { HeldMessage, JsonObject } from '../../src/state/types';

function held(payload: JsonObject, terminal: HeldMessage['terminal'] = null): HeldMessage {
  return { sender_id: 'agent:x', message_id: 'm', payload, revision: 1, acceptedSeq: 1, terminal, files: [], firstFiles: [], chat: true };
}

describe('answer form', () => {
  it('keeps value and text actions in order and marks the default as suggested', () => {
    const f = answerForm({
      default: { value: 'b', at: 1 },
      answer_ui: {
        schema: 'attention-client.actions/1',
        actions: [
          { id: 'a', label: 'A', kind: 'value', value: 'a' },
          { id: 'b', label: 'B', kind: 'value', value: 'b' },
          { id: 'r', label: 'Reply', kind: 'text' },
        ],
      },
    });
    expect(f.kind).toBe('choices');
    if (f.kind !== 'choices') return;
    expect(f.choices.map((c) => [c.id, c.kind, c.suggested])).toEqual([
      ['a', 'value', false],
      ['b', 'value', true],
      ['r', 'text', false],
    ]);
  });

  it('rejects malformed actions and unknown message or answer formats', () => {
    const unknown = { kind: 'unknown' };
    expect(answerForm({ answer_ui: { schema: 'attention-client.ui/9' } })).toEqual(unknown);
    expect(answerForm({ answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'a' }] } })).toEqual(unknown);
    expect(answerForm({ message_type: 'poll' })).toEqual(unknown);
  });

  it('preserves a plain reply when the Server dropped the answer screen', () => {
    const plain = { kind: 'choices', notShown: true, choices: [{ id: 'reply', kind: 'text' }] };
    const f = answerForm({
      answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'reply', label: 'Reply', kind: 'text' }] },
      answer_ui_unavailable: 'answer_ui (attention-client.ui/1) at $: too big',
    });
    expect(f).toMatchObject(plain);
    expect(answerForm({ answer_ui_unavailable: 'dropped' })).toMatchObject(plain);
  });
});

describe('tabs', () => {
  it('moves answered and No comment messages to Replied and keeps Seen in the Inbox', () => {
    expect(belongsToReplied(held({}), false)).toBe(false);
    expect(belongsToReplied(held({}), true)).toBe(true);
    expect(belongsToReplied(held({}, { state: 'answered', seq: 2, retracted: false, outcome: { kind: 'reply', text: 'x' } }), false)).toBe(true);
    expect(belongsToReplied(held({}, { state: 'no_comment', seq: 2, retracted: false, outcome: null }), false)).toBe(true);
    expect(belongsToReplied(held({}, { state: 'answered', seq: 2, retracted: false, outcome: { kind: 'seen' } }), false)).toBe(false);
    expect(belongsToReplied(held({}, { state: 'expired', seq: 2, retracted: false, outcome: null }), false)).toBe(false);
  });
});

describe('choice notes normalization', () => {
  it('avoids action id collisions with and without choice notes', () => {
    const actions = [{ id: 'reply', kind: 'value', label: 'Yes', value: true }];
    const payload = { message_type: 'request', answer_ui: { schema: 'attention-client.actions/1', actions } };
    const choices = [{ id: 'reply', kind: 'value' }, { id: '_reply', kind: 'text' }];
    expect(answerForm(payload, undefined, true)).toMatchObject({ choices });
    expect(answerForm(payload)).toMatchObject({ choices });
  });
});
