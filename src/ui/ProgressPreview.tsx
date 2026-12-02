import { useDateKey } from './listHooks';
import { memo } from 'preact/compat';
import { formatDate } from '../state/date-format';
import { progressPresentation, progressSnapshot } from '../state/progress';
import type { HeldMessage } from '../state/types';
const timeOptions = { hour: 'numeric', minute: '2-digit' } as const;

export const ProgressPreview = memo(function ProgressPreview({ message }: { message: HeldMessage }) {
  useDateKey();
  const snapshot = progressSnapshot(message.payload);
  if (!snapshot) return <span class="row-body">Progress unavailable</span>;
  const { label, segments, key } = progressPresentation(snapshot);
  const date = new Date(snapshot.updatedAt);
  return <span class="progress-preview">
    <span class="progress-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={snapshot.percent} aria-valuetext={`${snapshot.percent}%${label ? ` · ${label}` : ''}`}>
      {segments.map((segment, index) => <span key={index} class={`progress-segment phase-${segment.color}`} style={{ width: `${segment.width}%` }} />)}
    </span>
    <span class="progress-caption"><span>{snapshot.percent}%{label && ` · ${label}`}</span><time dateTime={date.toISOString()}>{formatDate(date, timeOptions)}</time></span>
    {key.length > 0 && <span class="progress-key" role="list" aria-label="Progress phases">
      {key.map(phase => <span key={phase.phase} role="listitem"><span class={`progress-swatch phase-${phase.color}`} aria-hidden="true" />{phase.label}</span>)}
    </span>}
  </span>;
});
