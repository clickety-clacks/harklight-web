import { expect, it } from 'vitest';
import { readMe, readTerminal } from '../../../src/v2/wire';

it('discovers choice notes only on explicit true and decodes notes additively', () => {
  for (const value of [undefined, false, 'true']) expect(readMe({ limits: {}, features: { choice_notes: value } })?.choiceNotes).toBe(false);
  expect(readMe({ limits: {}, features: { choice_notes: true } })?.choiceNotes).toBe(true);
  expect(readTerminal({ state: 'answered', answer: { kind: 'choice', id: 'yes', label: 'Yes', note: 'With changes', future: true } })?.answer).toEqual({ kind: 'choice', id: 'yes', label: 'Yes', note: 'With changes' });
  expect(readTerminal({ state: 'answered', answer: { kind: 'choice', id: 'yes', note: 42 } })?.answer).not.toHaveProperty('note');
});
