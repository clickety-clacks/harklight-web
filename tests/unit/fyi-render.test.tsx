import { options, render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/config';
import { App } from '../../src/ui/App';
import { Store } from '../../src/state/store';
import { applyItem, Model, viewOf } from '../../src/v2/model';
import type { Item } from '../../src/v2/wire';

const item = (id: string, progress = false, rev = 1): Item => ({
  item_id: id, rev, sender: 'example:agent', request_revision: 1,
  message: { title: `${id}-${rev}`, message_type: 'fyi', created_at: Date.now(),
    answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: { acknowledgment: 'seen' } }] },
    ...(progress ? { progress: { percent: 40, stage: 'Working', updated_at: new Date().toISOString(), segments: [{ stage: 'Working', width: 40 }] } } : {}),
  }, files: [], seen: false, chat: { available: false, started: false }, terminal: null, rank: { key: id },
});

describe('FYI and Progress render boundaries', () => {
  it('skips both lists and digest on status writes, and renders only the affected FYI or dismissal control', async () => {
    history.replaceState(null, '', '/inbox');
    const store = new Store(); const model = new Model();
    store.update(s => {
      s.loaded = true; s.connection = 'connected'; s.progressDismissal = true;
      for (let i = 0; i < 20; i++) { applyItem(s, model, item(`fyi-${i}`)); applyItem(s, model, item(`progress-${i}`, true)); }
      applyItem(s, model, { ...item('request'), message: { title: 'Request', message_type: 'request' } });
      s.view = viewOf(s);
    });
    const session = { canWrite: (s: Store['state']) => s.connection !== 'failed', loadAllPages: async () => {},
      markFyiSeen: async () => {}, dismissProgress: async () => {} } as any;
    const config = { ...DEFAULT_CONFIG, accountUrl: '', flags: { ...DEFAULT_CONFIG.flags, webClient: true, fyiInbox: true } };
    const el = document.createElement('div'); document.body.append(el);
    const internal = options as typeof options & { __r?: (v: any) => void }; const previous = internal.__r;
    let counts: Record<string, number> = {};
    internal.__r = v => { const name = v.type?.name; if (name) counts[name] = (counts[name] ?? 0) + 1; previous?.(v); };
    const update = async (fn: Parameters<Store['update']>[0]) => { counts = {}; await act(() => store.update(fn)); };
    try {
      await act(() => render(<App config={config} store={store} session={session} />, el));
      await act(() => (el.querySelector('.progress-more') as HTMLButtonElement).click());
      await act(() => (el.querySelector('.fyi-summary') as HTMLButtonElement).click());
      expect(el.querySelectorAll('.fyi-open').length).toBe(20);
      await update(s => { s.displayName = 'Updated profile'; });
      for (const name of ['InboxList', 'FyiList', 'FyiSummary', 'FyiRow', 'DismissProgress']) expect(counts[name] ?? 0, name).toBe(0);

      await update(s => { applyItem(s, model, { ...item('request', false, 2), message: { title: 'Changed request', message_type: 'request' } }); s.view = viewOf(s); });
      for (const name of ['FyiList', 'FyiSummary', 'FyiRow', 'DismissProgress']) expect(counts[name] ?? 0, name).toBe(0);

      await update(s => { applyItem(s, model, item('fyi-3', false, 2)); s.view = viewOf(s); });
      expect(counts.FyiRow).toBe(1); expect(counts.DismissProgress ?? 0).toBe(0); expect(counts.FyiSummary).toBe(1);
      expect(el.querySelector('[aria-label="fyi-3-2"]')).not.toBeNull();

      await update(s => { s.answers.set(model.keyFor('fyi-3')!, { state: 'sending', label: null, seen: true, noComment: false, control: 'seen' }); });
      expect(counts.FyiRow).toBe(1); expect(el.querySelector('[aria-label="Mark seen: fyi-3-2"]')?.textContent).toContain('Marking');
      await update(s => { s.dismissals.set(model.keyFor('progress-4')!, { state: 'sending' }); });
      expect(counts.FyiRow ?? 0).toBe(0); expect(counts.DismissProgress).toBe(1);
      expect(counts.MessageRow ?? 0).toBe(0);
      expect(el.querySelector<HTMLButtonElement>('[aria-label="Dismiss: progress-4-1"]')?.disabled).toBe(true);

      await update(s => { s.connection = 'failed'; });
      expect(el.querySelector<HTMLButtonElement>('[aria-label="Dismiss: progress-5-1"]')?.disabled).toBe(true);
      expect(el.querySelector<HTMLButtonElement>('[aria-label="Mark seen: fyi-5-1"]')?.disabled).toBe(true);
    } finally { internal.__r = previous; render(null, el); el.remove(); history.replaceState(null, '', '/'); }
  });
});
