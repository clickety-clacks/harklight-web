import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import type { ClientSession } from '../../src/client';
import { DEFAULT_CONFIG } from '../../src/config';
import { refreshDateFormats } from '../../src/state/date-format';
import { applyItem, viewOf } from '../../src/v2/model';
import { App } from '../../src/ui/App';
import { largeAccount } from '../helpers/large-account';
import { trackRenders } from '../helpers/render-counts';

const ROWS = ['MessageRow', 'ReplyRowView', 'FyiRow', 'DismissProgress'];
const session: ClientSession = {
  start() {}, stop() {}, nudge() {}, tryAgain() {},
  loadMore: async () => false, loadAllPages: async () => {}, markFyiSeen: async () => {}, dismissProgress: async () => {},
  readConversation() {}, answer: async () => {}, noComment: async () => {}, retryAnswer() {}, editFailedAnswer() {},
  chat: async () => {}, retryChat() {}, discardChat() {}, markRead() {},
  canWrite: s => s.loaded && s.connection !== 'failed' && s.connection !== 'inactive',
  fileHref: () => null, pictureBytes: async () => new ArrayBuffer(0),
};

it('bounds render work, formatter setup and connected DOM for a realistic 1,000-item account', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 23, 23, 59, 59));
  vi.stubGlobal('innerWidth', 1280);
  refreshDateFormats();
  const setup = vi.spyOn(Intl, 'DateTimeFormat');
  const { store, model, items } = largeAccount(Date.now());
  const config = { ...DEFAULT_CONFIG, accountUrl: '', flags: { ...DEFAULT_CONFIG.flags, webClient: true, fyiInbox: true } };
  const root = document.createElement('div'); document.body.append(root);
  const renders = trackRenders();
  const noRows = () => { for (const name of ROWS) expect(renders.count(name), name).toBe(0); };
  const update = async (write: Parameters<typeof store.update>[0]) => { renders.reset(); await act(() => store.update(write)); };
  history.replaceState(null, '', '/inbox');
  try {
    await act(() => render(<App store={store} session={session} config={config} />, root));
    expect(store.state.messages.size).toBe(1000);
    expect(root.querySelectorAll('[data-testid=reply-row]')).toHaveLength(100);
    // Budget includes collapsed Retracted rows: native Find depends on their DOM.
    // Today's manual baseline is about 10,800 elements. Catch duplication, not
    // small intentional UI additions. Both bounds are counts, never timings.
    expect(root.querySelectorAll('*').length).toBeLessThanOrEqual(14000);
    expect(root.querySelectorAll('[data-testid=row].type-request')).toHaveLength(800);
    expect(root.querySelectorAll('.retracted-group [data-testid=row]')).toHaveLength(100);

    // A real local Chat draft changes neither the account nor its list rows.
    const draftOpener = [...root.querySelectorAll<HTMLButtonElement>('[data-testid=row]')]
      .find(row => row.textContent?.includes('Audit message 997'))!;
    await act(() => draftOpener.click());
    const field = root.querySelector<HTMLTextAreaElement>('[aria-label="Write a message"]')!;
    expect(field).not.toBeNull();
    renders.reset();
    await act(() => { field.value = 'A local draft'; field.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(field.value).toBe('A local draft'); noRows(); expect(renders.count('App')).toBe(0);

    // Keep the full FYI pane mounted as well, so an ordinary feed change must
    // not invalidate its rows, digest or Progress dismissal controls.
    await act(() => root.querySelector<HTMLButtonElement>('.fyi-summary')!.click());
    expect(root.querySelectorAll('.fyi-open').length).toBeGreaterThanOrEqual(100);
    expect(root.querySelectorAll('.progress-dismiss button').length).toBeGreaterThan(0);
    expect(root.querySelectorAll('*').length).toBeLessThanOrEqual(19000);

    // Same public model -> Store -> actual App subscription path as item feed
    // changes. SSE transport decoding has its own existing integration suite.
    const changed = { ...items[997], rev: items.length + 1, message: { ...items[997].message, title: 'Audit message 997 updated' } };
    await update(s => { applyItem(s, model, changed); s.view = viewOf(s); });
    expect(root.textContent).toContain('Audit message 997 updated');
    expect(renders.count('MessageRow')).toBe(1);
    for (const name of ['ReplyRowView', 'FyiRow', 'DismissProgress', 'FyiList', 'FyiSummary']) expect(renders.count(name), name).toBe(0);
    expect(renders.count('App')).toBe(1); expect(renders.count('InboxList')).toBe(1);
    // Count meaningful list components above; wrappers and icons may evolve
    // without changing how much account/list data is invalidated.

    await update(s => { s.displayName = 'Updated profile'; }); noRows();
    // Both connection phases permit writing, so row controls stay identical.
    await update(s => { s.connection = 'reconnecting'; }); noRows();
    await update(s => { s.answers.set(model.keyFor('audit-1')!, {
      state: 'inactive', label: null, seen: false, noComment: false, control: 'form', draft: { text: 'Saved draft' },
    }); }); noRows();

    const time = () => [...root.querySelectorAll('[data-testid=row]')]
      .find(row => row.textContent?.includes('Audit message 997 updated'))!.querySelector('.time')!.textContent;
    expect(time()).not.toBe('Yesterday');
    // All date option variants have been warmed by the fixture's 21-day span.
    expect(setup.mock.calls.length).toBeLessThanOrEqual(5); // Environment plus four shared option sets.
    setup.mockClear(); renders.reset();
    await act(() => { vi.advanceTimersByTime(1000); });
    expect(time()).toBe('Yesterday');
    expect(renders.count('MessageRow')).toBeGreaterThan(600);
    expect(renders.count('ReplyRowView')).toBe(100);
    expect(renders.count('FyiRow')).toBeGreaterThanOrEqual(100);
    expect(setup.mock.calls.filter(args => args.length === 0)).toHaveLength(1); // Preference probe.
    expect(setup.mock.calls.filter(args => args.length > 0)).toHaveLength(0); // Option-specific formatters.
    expect(root.querySelectorAll('*').length).toBeLessThanOrEqual(19000);
  } finally {
    await act(() => render(null, root)); root.remove(); renders.stop();
    setup.mockRestore(); refreshDateFormats(); vi.useRealTimers(); vi.unstubAllGlobals(); history.replaceState(null, '', '/');
  }
});
