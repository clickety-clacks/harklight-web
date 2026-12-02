import { describe, expect, it } from 'vitest';
import { chatTime } from '../../src/state/message';

const now = new Date(2026, 11, 2, 15, 0);
const at = (y: number, mo: number, d: number, h = 14, mi = 34) => new Date(y, mo, d, h, mi).getTime();
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

describe('chatTime', () => {
  it('says Today and Yesterday with the time', () => {
    expect(chatTime(at(2026, 11, 2), now)).toBe(`Today, ${time(at(2026, 11, 2))}`);
    expect(chatTime(at(2026, 11, 1), now)).toBe(`Yesterday, ${time(at(2026, 11, 1))}`);
  });

  it('names the weekday within the last week, then a short date', () => {
    const fiveDays = at(2026, 10, 27);
    expect(chatTime(fiveDays, now)).toBe(`${new Date(fiveDays).toLocaleDateString(undefined, { weekday: 'long' })}, ${time(fiveDays)}`);
    const older = at(2026, 10, 20);
    expect(chatTime(older, now)).toBe(`${new Date(older).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}, ${time(older)}`);
  });

  it('always includes the year on older dates, and is empty without a time', () => {
    const lastYear = at(2025, 11, 30);
    expect(chatTime(lastYear, now)).toContain(new Date(lastYear).toLocaleDateString(undefined, { year: 'numeric' }));
    expect(chatTime(null, now)).toBe('');
    expect(chatTime(undefined, now)).toBe('');
  });
});
