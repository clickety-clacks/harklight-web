// A picked choice's optional note: the reply card frame around the choice and
// the note field inside it. Regular choices and custom form picks share it, so
// a note looks the same wherever it is offered.

export type NoteStatus = 'sending' | 'failed' | null;

/** The reply card frame and states around a picked choice and its note. */
export function noteCardClass(status: NoteStatus, dim: boolean): string {
  const cls = ['replycard', 'replycard--on', 'choice-noted'];
  if (status === 'sending') cls.push('replycard--sending');
  if (status === 'failed') cls.push('replycard--failed');
  if (dim) cls.push('choice--dim');
  return cls.join(' ');
}

/** The note field under a picked choice. */
export function NoteField(p: { value: string; disabled: boolean; onInput: (value: string) => void }) {
  return (
    <textarea class="rc-pane" aria-label="Add a note" placeholder="Add a note (optional)" value={p.value} disabled={p.disabled}
      onInput={(e) => p.onInput(e.currentTarget.value)} />
  );
}
