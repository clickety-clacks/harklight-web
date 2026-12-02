import { expect, it } from 'vitest';
import { progressPresentation, progressSnapshot, recognisedPhase } from '../../src/state/progress';
const payload = (visits: [string, number][], stage = 'Current status') => ({ progress: { percent: visits.reduce((sum, [, width]) => sum + width, 0), stage, updated_at: '2026-12-02T00:00:00Z', segments: visits.map(([stage, width]) => ({ stage, width })) } });
const show = (visits: [string, number][], stage?: string) => progressPresentation(progressSnapshot(payload(visits, stage))!);
it.each([
  ['spec_writing', 'spec_writing'], ['coding', 'coding'], ['review', 'review'],
  ['Coding', null], [' review', null], ['review ', null], ['Reviewing the patch', null], ['constructor', null],
])('recognises only exact phase names: %s', (stage, expected) => expect(recognisedPhase(stage)).toBe(expected));
it('keeps free text current and uses one secondary colour without a key', () => {
  const view = show([['Started work', 20], ['Building a fix', 10]]);
  expect(view.label).toBe('Current status');
  expect(view.key).toEqual([]);
  expect(view.segments.map(s => s.color)).toEqual(['secondary', 'secondary']);
});
it('hides the key for one recognised phase, including repeated visits', () => {
  const view = show([['coding', 20], ['coding', 10]], 'coding');
  expect(view.label).toBe('Coding'); expect(view.key).toEqual([]);
  expect(view.segments.map(s => s.color)).toEqual(['teal', 'teal']);
});
it('shows unique positive recognised phases in first-visit order at threshold two', () => {
  const view = show([['review', 5], ['coding', 0], ['spec_writing', 10], ['review', 5], ['coding', 10]]);
  expect(view.key).toEqual([
    { phase: 'review', label: 'Review', color: 'amber' },
    { phase: 'spec_writing', label: 'Spec writing', color: 'sky' },
    { phase: 'coding', label: 'Coding', color: 'teal' },
  ]);
  expect(show([['review', 0], ['coding', 30]]).key).toEqual([]);
  expect(show([['review', 10], ['coding', 20]]).key).toHaveLength(2);
});
it('never adds free text or case variations to mixed keys', () => {
  const view = show([['Coding', 5], ['coding', 10], ['Still working', 5], ['review', 10]]);
  expect(view.key.map(k => k.phase)).toEqual(['coding', 'review']);
  expect(view.segments.map(s => s.color)).toEqual(['secondary', 'teal', 'secondary', 'amber']);
});
it('keeps malformed snapshots unavailable and shares cached projections', () => {
  expect(progressSnapshot({ progress: null })).toBeNull();
  const p = payload([['coding', 20]]);
  const first = progressSnapshot(p)!;
  expect(progressSnapshot(p)).toBe(first);
  expect(progressPresentation(first)).toBe(progressPresentation(first));
  expect(progressSnapshot({ progress: { ...p.progress, segments: [{ stage: 'review', width: -1 }] } })).toBeNull();
});

it('preserves nonblank free-text labels verbatim and hides whitespace-only labels', () => {
  expect(show([['coding', 30]], '  Still working  ').label).toBe('  Still working  ');
  expect(show([['', 30]], '  ').label).toBe('');
  expect(show([['', 30]], '').segments[0].color).toBe('secondary');
  expect(progressSnapshot({ progress: { percent: 0, updated_at: '2026-12-02T00:00:00Z', segments: [] } })).toBeNull();
});
