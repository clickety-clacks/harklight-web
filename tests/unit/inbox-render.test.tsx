import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { trackRenders } from '../helpers/render-counts';
import { InboxList } from '../../src/ui/InboxList';
import { entries, type ReplyRow } from '../../src/state/inbox';
import { Store } from '../../src/state/store';
import { applyItem, Model, viewOf } from '../../src/v2/model';
import type { Item } from '../../src/v2/wire';

const item = (id: string, rev = 1): Item => ({ item_id: id, rev, sender: 'example:agent', request_revision: 1,
  message: { title: `${id}-${rev}`, message_type: 'request' }, files: [], seen: false,
  chat: { available: true, started: false, read_position: null, last_origin_reply: null },
  terminal: null, rank: { key: id } });

describe('Inbox rendering', () => {
  it('updates only the affected Progress dismissal in the ordinary list', async () => {
    const store = new Store(); const model = new Model();
    store.update(s => { for (let i = 0; i < 10; i++) applyItem(s, model, {
      ...item(`progress-${i}`), message: { title: `Progress ${i}`, message_type: 'fyi', progress: null },
    }); s.view = viewOf(s); });
    const el = document.createElement('div'); document.body.append(el);
    const session = { dismissProgress: async () => {} } as any;
    let canWrite = true;
    const renders = trackRenders();
    const draw = () => render(<InboxList dismissals={store.state.dismissals} progressDismissal canWrite={canWrite}
      session={session} tab="inbox" order="priority" onOrder={() => {}} entries={entries(store.state, 'inbox')}
      selected={null} expanded={new Set()} onToggleThread={() => {}} replyText={() => null} onOpenReply={() => {}}
      morePages={false} unread={() => false} seen={() => false} needsAnswer={() => false} submission={() => null}
      loaded onTab={() => {}} onOpen={() => {}} onSettings={() => {}} onNearEnd={() => {}} phone={false} />, el);
    try {
      await act(draw); expect(renders.count('DismissProgress')).toBe(10); renders.reset();
      store.update(s => { s.displayName = 'Changed profile'; }); await act(draw); expect(renders.count('DismissProgress')).toBe(0);
      store.update(s => { s.dismissals.set(model.keyFor('progress-3')!, { state: 'sending' }); });
      await act(draw); expect(renders.count('DismissProgress')).toBe(1); renders.reset();
      expect(el.querySelector<HTMLButtonElement>('[aria-label="Dismiss: Progress 3"]')?.disabled).toBe(true);
      canWrite = false; await act(draw); expect(renders.count('DismissProgress')).toBe(10);
      expect([...el.querySelectorAll<HTMLButtonElement>('.progress-dismiss button')].every(b => b.disabled)).toBe(true);
    } finally { renders.stop(); render(null, el); el.remove(); }
  });

  it('updates every reply-row field and invokes the latest reply action', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 11, 2, 23, 59, 59));
    const store = new Store(); const model = new Model();
    store.update(s => applyItem(s, model, item('parent')));
    const key = model.keyFor('parent')!;
    let row: ReplyRow = { type: 'reply', key, message: store.state.messages.get(key), conversationSeq: 1,
      openAt: 1, postedAt: 0, unseen: 1, priority: null, historical: false, history: false };
    let quote = 'Original quote'; const opened: string[] = [];
    const el = document.createElement('div'); document.body.append(el);
    const draw = (label: string) => render(<InboxList dismissals={store.state.dismissals} progressDismissal={store.state.progressDismissal} canWrite={true} session={{ canWrite: () => true } as any}
      tab="inbox" order="priority" onOrder={() => {}} entries={[row]} selected={null} expanded={new Set()}
      onToggleThread={() => {}} replyText={() => quote} onOpenReply={r => opened.push(`${label}:${r.openAt}`)}
      morePages={false} unread={() => false} seen={() => false} needsAnswer={() => true} submission={() => null}
      loaded onTab={() => {}} onOpen={() => {}} onSettings={() => {}} onNearEnd={() => {}} phone={false} />, el);
    try {
      await act(() => draw('first'));
      row = { ...row, conversationSeq: 2, openAt: 2, speakerName: 'New speaker', unseen: 3,
        priority: 'high', historical: true, history: true, postedAt: Date.now() };
      quote = 'Updated quote'; await act(() => draw('latest'));
      const button = el.querySelector<HTMLButtonElement>('[data-testid=reply-row]')!;
      expect(button.textContent).toContain('New speaker'); expect(button.textContent).toContain('Updated quote');
      expect(button.textContent).toContain('3 new'); expect(button.textContent).toContain('Previous priority: High priority');
      expect(button.classList.contains('row--history')).toBe(true); button.click(); expect(opened).toEqual(['latest:2']);
      row = { ...row, message: { ...row.message!, payload: { title: 'Changed parent', message_type: 'fyi' } } };
      await act(() => draw('parent changed')); expect(button.textContent).toContain('Changed parent');
      expect(button.classList.contains('type-request')).toBe(false);
      expect(button.querySelector('time')?.textContent).not.toContain('Yesterday');
      await act(() => { vi.advanceTimersByTime(2000); });
      expect(button.querySelector('time')?.textContent).toContain('Yesterday');
    } finally { render(null, el); el.remove(); vi.useRealTimers(); }
  });

  it('renders only the changed message and updates selection without stale click handlers', async () => {
    const store = new Store(); const model = new Model();
    store.update(s => { for (let i = 0; i < 20; i++) applyItem(s, model, item(`item-${i}`)); s.view = viewOf(s); });
    const el = document.createElement('div'); document.body.append(el);
    const seen: string[] = [];
    let status = false;
    const renders = trackRenders();
    const draw = (selected: string | null = null, label = 'first') => {
      const projected = entries(store.state, 'inbox');
      const replies: ReplyRow[] = projected.filter(e => e.type === 'message').map(e => ({
        type: 'reply', key: e.key, message: e.message, conversationSeq: 1, openAt: 1, postedAt: 0,
        unseen: 1, priority: null, historical: false, history: false,
      }));
      return render(<InboxList dismissals={store.state.dismissals} progressDismissal={store.state.progressDismissal} canWrite={true}
      session={{ canWrite: () => true } as any} tab="inbox" order="priority" onOrder={() => {}}
      entries={[...projected, ...replies]} selected={selected} expanded={new Set()} onToggleThread={() => {}}
      replyText={() => null} onOpenReply={() => {}} morePages={false} unread={key => status && key === model.keyFor('item-3')} seen={key => status && key === model.keyFor('item-3')}
      needsAnswer={() => true} submission={key => status && key === model.keyFor('item-3') ? 'failed' : null} loaded onTab={() => {}} onOpen={key => seen.push(`${label}:${key}`)}
      onSettings={() => {}} onNearEnd={() => {}} phone={false} />, el);
    };
    try {
      await act(() => draw()); expect(renders.count('MessageRow')).toBe(20); expect(renders.count('ReplyRowView')).toBe(20); renders.reset();
      store.update(s => { applyItem(s, model, item('item-3', 2)); s.view = viewOf(s); });
      await act(() => draw()); expect(el.textContent).toContain('item-3-2'); expect(renders.count('MessageRow')).toBe(1); expect(renders.count('ReplyRowView')).toBe(1); renders.reset();
      const key = model.keyFor('item-3')!;
      await act(() => draw(key, 'latest')); expect(renders.count('MessageRow')).toBe(1); expect(renders.count('ReplyRowView')).toBe(0);
      (el.querySelector('[aria-current=true]') as HTMLButtonElement).click(); expect(seen).toEqual([`latest:${key}`]);
      renders.reset(); status = true; await act(() => draw(key)); expect(renders.count('MessageRow')).toBe(1);
      const selectedRow = el.querySelector('[aria-current=true]')!;
      expect(selectedRow.textContent).toContain('Unread chat reply'); expect(selectedRow.textContent).toContain('Seen');
      expect(selectedRow.querySelector('[aria-label="Couldn\'t send"]')).not.toBeNull();
    } finally { renders.stop(); render(null, el); el.remove(); }
  });
});
