import { describe, expect, it } from 'vitest';
import { Store } from '../../src/state/store';

describe('Store transactions', () => {
  const answer = { state: 'sending' as const, label: 'Yes', seen: false, noComment: false, control: 'yes' };

  it('publishes answer changes without modifying prior snapshots', () => {
    const store = new Store();
    store.update(s => { s.answers.set('one', answer).set('two', answer); });
    const before = store.state;
    store.update(s => {
      s.answers.delete('one');
      s.answers.set('two', { ...answer, state: 'accepted' });
    });
    expect(before.answers.get('one')?.state).toBe('sending');
    expect(before.answers.get('two')?.state).toBe('sending');
    expect(store.state.answers.has('one')).toBe(false);
    expect(store.state.answers.get('two')?.state).toBe('accepted');
  });

  it('rolls back a failed transaction', () => {
    const store = new Store();
    expect(() => store.update(s => {
      s.answers.set('x', answer);
      throw Error('failed');
    })).toThrow('failed');
    expect(store.state.answers.size).toBe(0);
  });
});
