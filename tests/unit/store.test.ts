import { describe, expect, it } from 'vitest';
import { Store } from '../../src/state/store';

describe('Store transactions', () => {
  it('retains collection identities for status writes and no-op map edits', () => {
    const store = new Store(); const before = store.state;
    store.update(s => { s.connection = 'connected'; s.messages.delete('absent'); s.answers.clear(); });
    expect(store.state).not.toBe(before);
    for (const key of ['messages', 'threads', 'answers', 'dismissals', 'chatSends'] as const) expect(store.state[key]).toBe(before[key]);
  });

  it('copies on first write, supports Map iteration and leaves prior snapshots intact', () => {
    const store = new Store();
    const answer = { state: 'sending' as const, label: 'Yes', seen: false, noComment: false, control: 'yes' };
    store.update(s => { s.answers.set('one', answer).set('two', answer); });
    const before = store.state;
    store.update(s => {
      expect(s.answers.size).toBe(2); expect([...s.answers.keys()]).toEqual(['one', 'two']);
      s.answers.delete('one'); s.answers.set('two', { ...answer, state: 'accepted' });
      expect([...s.answers.values()][0].state).toBe('accepted');
    });
    expect(before.answers.size).toBe(2); expect(before.answers.get('two')).toBe(answer);
    expect(store.state.answers).not.toBe(before.answers); expect(store.state.messages).toBe(before.messages);
    const answers = store.state.answers;
    store.update(s => { s.answers.set('two', answers.get('two')!); });
    expect(store.state.answers).toBe(answers);
    store.update(s => s.answers.clear()); expect(store.state.answers.size).toBe(0); expect(answers.size).toBe(1);
  });

  it('supports explicit replacements and rolls back a failed transaction', () => {
    const store = new Store(); const replacement = new Map();
    store.update(s => { s.messages = replacement; }); expect(store.state.messages).toBe(replacement);
    const before = store.state;
    expect(() => store.update(s => { s.answers.set('x', {} as any); throw Error('failed'); })).toThrow('failed');
    expect(store.state).toBe(before); expect(before.answers.size).toBe(0);
  });
});
