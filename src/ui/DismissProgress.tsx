import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ClientSession } from '../client';
import { isProgress, progressDismissed, title } from '../state/message';
import type { State } from '../state/store';
import { keyOf, type HeldMessage } from '../state/types';

export function DismissProgress({ message, state, session, onFocus, onRemoved }: {
  message: HeldMessage; state: State; session: ClientSession;
  onFocus?: (button: HTMLButtonElement) => void;
  onRemoved?: () => void;
}) {
  const focused = useRef(false);
  const dismissed = progressDismissed(message);
  useLayoutEffect(() => {
    if (!dismissed || !focused.current) return;
    focused.current = false;
    if (document.activeElement === document.body) onRemoved?.();
  }, [dismissed]);
  if (!state.progressDismissal || !isProgress(message.payload) || dismissed) return null;
  const submission = state.dismissals.get(keyOf(message));
  const failed = submission?.state === 'failed';
  return <span class="progress-dismiss">
    <button type="button" class="btn btn--bordered" aria-label={`Dismiss: ${title(message)}`}
      onFocus={(event) => { focused.current = true; onFocus?.(event.currentTarget); }}
      onBlur={(event) => { if (event.relatedTarget) focused.current = false; }}
      disabled={!session.canWrite(state) || submission?.state === 'sending'} onClick={() => void session.dismissProgress(message)}>
      {submission?.state === 'sending' ? 'Dismissing…' : failed && submission.resend ? 'Retry Dismiss' : 'Dismiss'}
    </button>
    {failed && <span role="status">{submission.reason === 'stale_revision' ? 'Progress changed. Review it and dismiss again.' : 'Could not dismiss this Progress.'}</span>}
  </span>;
}
