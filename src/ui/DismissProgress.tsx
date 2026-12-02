import { memo } from 'preact/compat';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ClientSession } from '../client';
import { supportsProgressWrites, progressDismissed, title } from '../state/message';
import type { Dismissal } from '../state/store';
import type { HeldMessage } from '../state/types';

export const DismissProgress = memo(function DismissProgress({ message, enabled, canWrite, submission, session, onFocus, onRemoved }: {
  message: HeldMessage; enabled: boolean; canWrite: boolean; submission?: Dismissal; session: ClientSession;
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
  if (!enabled || !supportsProgressWrites(message.payload) || dismissed) return null;
  const failed = submission?.state === 'failed';
  return <span class="progress-dismiss">
    <button type="button" class="btn btn--bordered" aria-label={`Dismiss: ${title(message)}`}
      onFocus={(event) => { focused.current = true; onFocus?.(event.currentTarget); }}
      onBlur={(event) => { if (event.relatedTarget) focused.current = false; }}
      disabled={!canWrite || submission?.state === 'sending'} onClick={() => void session.dismissProgress(message)}>
      {submission?.state === 'sending' ? 'Dismissing…' : failed && submission.resend ? 'Retry Dismiss' : 'Dismiss'}
    </button>
    {failed && <span role="status">{submission.reason === 'stale_revision' ? 'Progress changed. Review it and dismiss again.' : 'Could not dismiss this Progress.'}</span>}
  </span>;
});
