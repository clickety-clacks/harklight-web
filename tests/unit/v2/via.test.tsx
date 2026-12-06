// @vitest-environment jsdom
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
import { senderLabel, viaSuffix } from '../../../src/state/message';
import { initialState } from '../../../src/state/store';
import { Chat, type ChatProps } from '../../../src/ui/Chat';
import { MessageHeading } from '../../../src/ui/MessageContent';
import { applyEntry, applyItem, keyOfItem, Model, viewOf, wantThread } from '../../../src/v2/model';
import { entries } from '../../../src/state/inbox';
import { readEntry, readItem } from '../../../src/v2/wire';

const VIA = { kind: 'device', label: 'Build server', id: 'opaque-1' };

const wireItem = (over: object = {}) => ({
  item_id: 'it_1', rev: 1, sender: 'agent:a', request_revision: 1, message: { title: 'T', display_name: 'Deploy agent' },
  files: [], seen: false, chat: { available: true, started: true }, rank: { key: 'a' }, ...over,
});

const wireEntry = (over: object = {}) => ({
  entry_id: 'en_1', item_id: 'it_1', rev: 2, position: 1, kind: 'reply', author: 'origin', request_revision: 1,
  text: 'x', state: 'active', ...over,
});

describe('the sender line with the connection it came through', () => {
  it('follows the label with the connection when they differ', () => {
    expect(viaSuffix('Deploy agent', { label: 'Build server' })).toBe(' · via Build server');
  });

  it('shows the label once when it names the connection, ignoring case and surrounding space', () => {
    expect(viaSuffix('Build server', { label: 'Build server' })).toBe('');
    expect(viaSuffix(' build SERVER', { label: 'Build server  ' })).toBe('');
  });

  it('shows the label alone without a connection (an older Server)', () => {
    expect(viaSuffix('Deploy agent', undefined)).toBe('');
    expect(viaSuffix('Deploy agent', null)).toBe('');
  });

  it('shows app:x/y labels verbatim', () => {
    expect(viaSuffix('Deploy agent', { label: 'app:example/tool' })).toBe(' · via app:example/tool');
  });
});

describe('reading via', () => {
  it('reads Item.via and Entry.via', () => {
    expect(readItem(wireItem({ via: VIA }))!.via).toEqual(VIA);
    expect(readEntry(wireEntry({ via: { ...VIA, kind: 'harklight' } }))!.via).toEqual({ ...VIA, kind: 'harklight' });
  });

  it.each<[string, unknown]>([
    ['missing', undefined],
    ['null', null],
    ['not an object', 'Build server'],
    ['an unknown kind', { ...VIA, kind: 'satellite' }],
    ['no label', { kind: 'device', id: 'opaque-1' }],
    ['a non-string label', { ...VIA, label: 7 }],
    ['no id', { kind: 'device', label: 'Build server' }],
  ])('treats a via that is %s as not provided, keeping the item and entry', (_, via) => {
    const item = readItem(wireItem({ via }));
    const entry = readEntry(wireEntry({ via }));
    expect(item).not.toBeNull();
    expect(item!.via).toBeUndefined();
    expect(entry).not.toBeNull();
    expect(entry!.via).toBeUndefined();
  });
});

describe('where the connection is drawn', () => {
  const K = keyOfItem({ sender: 'agent:a', item_id: 'it_1' });

  function world(itemVia?: unknown) {
    const s = initialState();
    const m = new Model();
    applyItem(s, m, readItem(wireItem(itemVia === undefined ? {} : { via: itemVia }))!);
    wantThread(s, K);
    return { s, add: (over: object) => applyEntry(s, m, readEntry(wireEntry(over))!) };
  }

  it('shows it in the message heading, and the label alone without one', () => {
    const el = document.createElement('div');
    const w = world(VIA);
    render(<MessageHeading message={w.s.messages.get(K)!} timestamp={null} />, el);
    expect(el.querySelector('.msg-head')!.textContent).toContain('Deploy agent · via Build server');
    const old = world();
    render(<MessageHeading message={old.s.messages.get(K)!} timestamp={null} />, el);
    expect(el.querySelector('.msg-head')!.textContent).toContain('Deploy agent');
    expect(el.querySelector('.msg-head')!.textContent).not.toContain('via');
  });

  it('shows it on agent and Harklight Chat entries but never on a person-authored one', () => {
    const w = world(VIA);
    w.add({ entry_id: 'en_a', position: 1, via: VIA });
    w.add({ entry_id: 'en_h', position: 2, author: 'server', speaker: { kind: 'server', id: 's', display_name: 'Harklight' },
      shared_entry_id: 'sh_h', via: { kind: 'harklight', label: 'Harklight', id: 'h' } });
    w.add({ entry_id: 'en_p', position: 3, author: 'person', speaker: { kind: 'person', id: 'other', display_name: 'Sam' },
      shared_entry_id: 'sh_p', via: VIA });
    const el = document.createElement('div');
    const message = w.s.messages.get(K)!;
    const props: ChatProps = {
      message, sender: senderLabel(message), thread: w.s.threads.get(K), sends: [], open: true, available: true, attachments: false,
      uploadCap: null, canSend: true, paused: false, onClose() {}, column: true, draft: { text: '', files: [] }, onDraft() {},
      onSend() {}, onRetry() {}, onReplyVisible() {}, fileHref: () => '',
    };
    render(<Chat {...props} />, el);
    const who = [...el.querySelectorAll('.who')].map((n) => n.textContent);
    expect(who).toEqual(['Deploy agent · via Build server', 'Harklight', 'Sam']);
  });
});

describe('the connection in Inbox reply rows and thread groups', () => {
  const ui = { schema: 'attention-client.actions/1', actions: [{ id: 'ok', label: 'OK', kind: 'value', value: 'ok' }] };

  function replyRow(entryOver: object) {
    const s = initialState();
    const m = new Model();
    applyItem(s, m, readItem(wireItem({ chat: { available: true, started: true, last_origin_reply: 'en_4', unread_replies: 1 } }))!);
    const k = keyOfItem({ sender: 'agent:a', item_id: 'it_1' });
    wantThread(s, k);
    applyEntry(s, m, readEntry(wireEntry({ entry_id: 'en_4', position: 4, shared_entry_id: 'sh_4',
      speaker: { kind: 'sender', id: 'agent:a', display_name: 'Release team' }, ...entryOver }))!);
    s.view = viewOf(s);
    const row = entries(s, 'inbox').find((e) => e.type === 'reply');
    return row && row.type === 'reply' ? row.speakerName : undefined;
  }

  it('names the connection beside a reply speaker, and the speaker alone without one', () => {
    expect(replyRow({ via: { kind: 'connector', label: 'Release desk', id: 'c' } })).toBe('Release team · via Release desk');
    expect(replyRow({ via: { kind: 'connector', label: 'release TEAM', id: 'c' } })).toBe('Release team');
    expect(replyRow({})).toBe('Release team');
  });

  function groupLabel(via?: object) {
    const s = initialState();
    const m = new Model();
    for (const [id, key] of [['it_1', 'a'], ['it_2', 'b']]) {
      applyItem(s, m, readItem(wireItem({ item_id: id, thread: 't', rank: { key, section: 'current' },
        message: { title: id, display_name: 'Deploy agent', answer_ui: ui }, ...(via ? { via } : {}) }))!);
    }
    s.view = viewOf(s);
    const group = entries(s, 'inbox')[0];
    return group.type === 'thread' ? group.label : undefined;
  }

  it('names the connection in a thread group heading, once when it matches, and the label alone without one', () => {
    expect(groupLabel(VIA)).toBe('2 messages from Deploy agent · via Build server');
    expect(groupLabel({ ...VIA, label: 'Deploy Agent' })).toBe('2 messages from Deploy agent');
    expect(groupLabel()).toBe('2 messages from Deploy agent');
  });
});
