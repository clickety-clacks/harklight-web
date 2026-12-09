import { memo } from 'preact/compat';
import { useLayoutEffect, useRef } from 'preact/hooks';
import type { ClientSession } from '../client';
import { isProgress, progressDismissed, title } from '../state/message';
import type { Dismissal } from '../state/store';
import type { HeldMessage } from '../state/types';

export const DismissProgress = memo(function DismissProgress({ message, enabled, canWrite, submission, session, onFocus, onRemoved, clear }: {
  message: HeldMessage; enabled: boolean; canWrite: boolean; submission?: Dismissal; session: ClientSession;
  /** The Progress page's wording: a bar is cleared from the screen. */
  clear?: boolean;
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
  if (!enabled || !isProgress(message.payload) || dismissed) return null;
  const failed = submission?.state === 'failed';
  const [verb, doing, noun] = clear ? ['Clear', 'Clearing…', 'clear'] : ['Dismiss', 'Dismissing…', 'dismiss'];
  return <span class="progress-dismiss">
    <button type="button" class="btn btn--bordered" aria-label={`${verb}: ${title(message)}`}
      onFocus={(event) => { focused.current = true; onFocus?.(event.currentTarget); }}
      onBlur={(event) => { if (event.relatedTarget) focused.current = false; }}
      disabled={!canWrite || submission?.state === 'sending'} onClick={() => void session.dismissProgress(message)}>
      {submission?.state === 'sending' ? doing : failed && submission.resend ? `Retry ${verb}` : verb}
    </button>
    {failed && <span role="status">{submission.reason === 'stale_revision' ? `Progress changed. Review it and ${noun} again.` : `Could not ${noun} this Progress.`}</span>}
  </span>;
});
