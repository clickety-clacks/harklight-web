import { describe, expect, it } from 'vitest';
import { answerForm, answeredText, belongsToReplied, initials, messageType, priorityOf, senderLabel } from '../../src/state/message';
import type { HeldMessage, JsonObject } from '../../src/state/types';

const seen = {
  schema: 'attention-client.actions/1',
  actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: { acknowledgment: 'seen' } }],
};

function held(payload: JsonObject, terminal: HeldMessage['terminal'] = null): HeldMessage {
  return { sender_id: 'agent:x', message_id: 'm', payload, revision: 1, acceptedSeq: 1, terminal, files: [], firstFiles: [], chat: true };
}

describe('message type', () => {
  it('maps message_type and message_kind to the five design types', () => {
    expect(messageType({ message_type: 'request' })).toBe('request');
    expect(messageType({ message_type: 'request', message_kind: 'blocker' })).toBe('error');
    expect(messageType({ message_type: 'fyi', answer_ui: seen })).toBe('info');
    expect(messageType({ message_type: 'fyi', message_kind: 'success', answer_ui: seen })).toBe('done');
    expect(messageType({ message_type: 'fyi', message_kind: 'blocker', answer_ui: seen })).toBe('warn');
  });
  it('reads an untyped message by its answer form', () => {
    expect(messageType({ answer_ui: seen })).toBe('info');
    expect(messageType({ title: 'x' })).toBe('request');
  });
});

describe('answer form', () => {
  it('offers a text reply when the message has no answer controls', () => {
    const f = answerForm({ title: 't' });
    expect(f).toEqual({ kind: 'choices', choices: [{ id: 'reply', label: 'Reply', kind: 'text', suggested: false }] });
  });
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
  const plain = { kind: 'choices', notShown: true, choices: [{ id: 'reply', label: 'Reply', kind: 'text', suggested: false }] };
  it('shows the update placeholder for a message type or answer format it cannot draw', () => {
    const unknown = { kind: 'unknown' };
    expect(answerForm({ answer_ui: { schema: 'attention-client.ui/1' } })).toEqual(unknown);
    expect(answerForm({ answer_ui: { schema: 'attention-client.ui/9' } })).toEqual(unknown);
    expect(answerForm({ answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'a' }] } })).toEqual(unknown);
    expect(answerForm({ message_type: 'poll' })).toEqual(unknown);
    expect(messageType({ message_type: 'poll' })).toBe('unknown');
    expect(answerForm({ message_type: 'request' }).kind).toBe('choices');
  });
  it('says so when the Server replaced the screen with the plain Reply', () => {
    const f = answerForm({
      answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'reply', label: 'Reply', kind: 'text' }] },
      answer_ui_unavailable: 'answer_ui (attention-client.ui/1) at $: too big',
    });
    expect(f).toEqual({ kind: 'choices', notShown: true, choices: [{ id: 'reply', label: 'Reply', kind: 'text', suggested: false, description: undefined }] });
    expect(answerForm({ answer_ui_unavailable: 'dropped' })).toEqual(plain);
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

describe('labels', () => {
  it('uses the display name, else the short sender id', () => {
    expect(senderLabel({ sender_id: 'agent:research', payload: { display_name: 'Research agent' } })).toBe('Research agent');
    expect(senderLabel({ sender_id: 'app:team/deploy', payload: {} })).toBe('deploy');
    expect(initials('Research agent')).toBe('RA');
  });
  it('takes priority from the view score', () => {
    expect(priorityOf(0.95)).toBe('urgent');
    expect(priorityOf(0.75)).toBe('high');
    expect(priorityOf(0.5)).toBe(null);
    expect(priorityOf(null)).toBe(null);
  });
  it('shows the Server outcome text on the answered card, else this tab’s choice', () => {
    const reply = held({}, { state: 'answered', seq: 2, retracted: false, outcome: { kind: 'reply', text: 'Book it' } });
    expect(answeredText(reply, 'ignored')).toBe('Book it');
    const bare = held({}, { state: 'answered', seq: 2, retracted: false, outcome: null });
    expect(answeredText(bare, 'Approve')).toBe('Approve');
    expect(answeredText(bare, null)).toBe(null);
  });
});

import { applyPreview, DEFAULT_CONFIG, mergeConfig } from '../../src/config';

describe('web client flag', () => {
  function mem() {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  }
  it('is off by default and turns on only in a browser that asked for the preview', () => {
    expect(DEFAULT_CONFIG.flags.webClient).toBe(false);
    const st = mem();
    expect(applyPreview(DEFAULT_CONFIG, '', st).flags.webClient).toBe(false);
    expect(applyPreview(DEFAULT_CONFIG, '#preview', st).flags.webClient).toBe(true);
    expect(applyPreview(DEFAULT_CONFIG, '', st).flags.webClient).toBe(true);
    expect(applyPreview(DEFAULT_CONFIG, '#preview-off', st).flags.webClient).toBe(false);
  });
  it('turns every feature on in the previewing browser, leaving the deployment settings alone', () => {
    const st = mem();
    const live = { ...DEFAULT_CONFIG, flags: { webClient: true, answerForms: true, attachments: false } };
    expect(applyPreview(live, '', st).flags.attachments).toBe(false);
    expect(applyPreview(live, '#preview', st).flags).toEqual({ webClient: true, answerForms: true, attachments: true, fyiInbox: true });
    expect(live.flags.attachments).toBe(false);
  });
  it('groups FYIs by default, and a deployment can turn that off', () => {
    expect(DEFAULT_CONFIG.flags.fyiInbox).toBe(true);
    expect(mergeConfig(DEFAULT_CONFIG, { flags: { webClient: true } }).flags.fyiInbox).toBe(true);
    expect(mergeConfig(DEFAULT_CONFIG, { flags: { fyiInbox: false } }).flags.fyiInbox).toBe(false);
  });
  it('has no relay settings left: a deployment config naming them changes nothing', () => {
    const c = mergeConfig(DEFAULT_CONFIG, { relayPath: '/browser/relay', filesPath: '/browser/v1', flags: { clientApiV2: false } });
    expect(c).toEqual(DEFAULT_CONFIG);
    expect(c.apiPath).toBe('/v2');
  });

});

describe('choice notes normalization', () => {
  const value = { id: 'yes', kind: 'value', label: 'Yes', value: true };
  const text = { id: 'custom', kind: 'text', label: 'Explain why' };
  const payload = (actions: JsonObject[]) => ({ message_type: 'request', answer_ui: { schema: 'attention-client.actions/1', actions } });
  it('moves an existing text action last and calls it Other only when capable', () => {
    const p = payload([text, value]);
    expect(answerForm(p, undefined, true)).toMatchObject({ choiceNotes: true, choices: [value, { id: 'custom', kind: 'text', label: 'Other' }] });
    expect(answerForm(p)).toMatchObject({ choices: [{ label: 'Explain why' }, { label: 'Yes' }] });
  });
  it('adds Other to stored choices without colliding with action ids; older servers retain Reply', () => {
    const p = payload([{ ...value, id: 'reply' }]);
    expect(answerForm(p, undefined, true)).toMatchObject({ choices: [{ id: 'reply' }, { id: '_reply', label: 'Other' }] });
    expect(answerForm(p)).toMatchObject({ choices: [{ id: 'reply' }, { label: 'Reply' }] });
  });
  it('leaves open text questions, Seen and unavailable forms unchanged', () => {
    for (const p of [payload([text]), { answer_ui: seen }, { answer_ui_unavailable: true }]) {
      expect(answerForm(p as JsonObject, undefined, true)).toEqual(answerForm(p as JsonObject));
    }
  });
});
