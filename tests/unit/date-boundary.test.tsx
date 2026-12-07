import { expect, it } from 'vitest';
import { chatTime, friendlyTime } from '../../src/state/message';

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
