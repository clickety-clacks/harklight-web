// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorLog } from '../../../src/v2/errorLog';
import { FocusReporter } from '../../../src/v2/focus';

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

function ok() {
  return new Response('{}');
}

describe('browser focus', () => {
  let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;
  let reporter: FocusReporter;
  const reports = () => fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    Object.defineProperty(navigator, 'locks', {
      configurable: true, value: { request: (_name: string, run: () => unknown) => run() },
    });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => ok());
    reporter = new FocusReporter({ base: '/v2', fetch, log: new ErrorLog() }, 'Web, Chrome on Linux');
  });

  afterEach(() => {
    reporter.dispose();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('replaces queued navigation with signed_out and stops reporting', async () => {
    let release!: (res: Response) => void;
    fetch.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    reporter.update({ screen: 'inbox' });
    reporter.update({ screen: 'settings' });
    const signedOut = reporter.signOut();
    release(ok());
    await signedOut;
    await tick(120_000);
    expect(reports().map((r) => r.screen)).toEqual(['inbox', 'signed_out']);
  });

  it('bounds the wait for sign-out when a request stalls', async () => {
    fetch.mockImplementationOnce((_url, init) =>
      new Promise((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))));
    reporter.update({ screen: 'inbox' });
    const signedOut = reporter.signOut();
    await tick(1_000);
    await signedOut;
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(reports()).toHaveLength(1);
  });
});
