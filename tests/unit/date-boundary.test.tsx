import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, expect, it, vi } from 'vitest';
import { chatTime, friendlyTime } from '../../src/state/message';
import { refreshDateFormats } from '../../src/state/date-format';
import { useDateBoundary } from '../../src/ui/useDateBoundary';

const el = document.createElement('div');
afterEach(() => { act(() => render(null, el)); vi.useRealTimers(); refreshDateFormats(); });
function Label() { useDateBoundary(); return <span>{chatTime(new Date(2026, 0, 1, 23, 59).getTime())}</span>; }
it('refreshes a mounted label at midnight and on resume, then removes its timer', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 23, 59, 59));
  act(() => render(<Label />, el));
  expect(el.textContent).toContain('Today,');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(el.textContent).toContain('Yesterday,');
  vi.setSystemTime(new Date(2026, 0, 3, 12));
  act(() => { window.dispatchEvent(new Event('focus')); });
  expect(el.textContent).not.toContain('Yesterday,');
  act(() => render(null, el));
  expect(vi.getTimerCount()).toBe(0);
});
it('shares one clock across siblings and keeps it until the last consumer unmounts', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 23, 59, 59));
  act(() => render(<><Label /><Label /></>, el));
  expect(vi.getTimerCount()).toBe(1);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(el.textContent?.match(/Yesterday,/g)).toHaveLength(2);
  act(() => render(<Label />, el));
  expect(vi.getTimerCount()).toBe(1);
  vi.setSystemTime(new Date(2026, 0, 3, 12));
  act(() => { window.dispatchEvent(new Event('pageshow')); });
  expect(el.textContent).not.toContain('Yesterday,');
  act(() => render(null, el));
  expect(vi.getTimerCount()).toBe(0);
});
it('retains formatters at midnight and rebuilds them for a changed system zone on resume', () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 0, 1, 23, 59, 59));
  refreshDateFormats();
  const Original = Intl.DateTimeFormat;
  // Model the system's default Intl zone changing while the page sleeps.
  // Explicit formatter zones still win; browser tests cover actual zone changes.
  let zone = 'UTC';
  const setup = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (locales, options) {
    return new Original(locales ?? 'en-US', { ...options, timeZone: options?.timeZone ?? zone });
  });
  try {
    act(() => render(<Label />, el));
    expect(el.textContent).toContain('Today,');
    expect(setup).toHaveBeenCalledTimes(2);
    setup.mockClear();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(el.textContent).toContain('Yesterday,');
    expect(setup.mock.calls.filter(args => args.length === 0)).toHaveLength(1);
    expect(setup.mock.calls.filter(args => args.length > 0)).toHaveLength(0);
    const beforeResume = el.textContent;
    setup.mockClear();
    zone = 'Pacific/Honolulu';
    act(() => { window.dispatchEvent(new Event('pageshow')); });
    const expectedTime = new Original('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone })
      .format(new Date(2026, 0, 1, 23, 59));
    expect(el.textContent).toBe(`Yesterday, ${expectedTime}`);
    expect(el.textContent).not.toBe(beforeResume);
    expect(setup).toHaveBeenCalledTimes(2);
  } finally { setup.mockRestore(); }
});
it('preserves the six-day cutoff, year edge, future dates and missing times', () => {
  const now = new Date(2026, 0, 2, 12);
  for (const days of [0, 1, 2, 6, 7, -1, 370]) {
    const d = new Date(2026, 0, 2 - days, 10, 34);
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const weekday = d.toLocaleDateString(undefined, { weekday: 'long' });
    const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    expect(chatTime(+d, now)).toBe(`${days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days >= 2 && days <= 6 ? weekday : date}, ${time}`);
    expect(friendlyTime(+d, now)).toBe(days === 0 ? time : days === 1 ? 'Yesterday' : days >= 2 && days <= 6 ? weekday : d.toLocaleDateString(undefined, { dateStyle: 'short' }));
  }
  expect(friendlyTime(null, now)).toBe('');
});
it('uses calendar days across spring and autumn DST transitions', () => {
  // Run this file with TZ=America/New_York as well as the default test zone.
  for (const [month, day] of [[2, 9], [10, 2]]) {
    const now = new Date(2026, month, day, 0, 30);
    const yesterday = new Date(2026, month, day - 1, 0, 30);
    expect(friendlyTime(+yesterday, now)).toBe('Yesterday');
    expect(chatTime(+yesterday, now)).toMatch(/^Yesterday, /);
  }
});
it('reuses formatter setup across rows and invalidates on preference refresh', () => {
  refreshDateFormats();
  const setup = vi.spyOn(Intl, 'DateTimeFormat');
  const date = new Date(2026, 0, 1, 12);
  for (let n = 0; n < 100; n++) chatTime(+date, date);
  expect(setup).toHaveBeenCalledTimes(2); // environment plus time format
  refreshDateFormats();
  chatTime(+date, date);
  expect(setup).toHaveBeenCalledTimes(4);
  setup.mockRestore();
});
