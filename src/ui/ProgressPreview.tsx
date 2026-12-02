import { formatDate } from '../state/date-format';
import { progressSnapshot } from '../state/progress';
import type { HeldMessage } from '../state/types';
const stageLabel = (stage: string) => ({ spec_writing: 'Spec writing', coding: 'Coding', review: 'Review' }[stage] ?? stage);

export function ProgressPreview({ message }: { message: HeldMessage }) {
  const snapshot = progressSnapshot(message.payload);
  if (!snapshot) return <span class="row-body">Progress unavailable</span>;
  const label = stageLabel(snapshot.stage).trim();
  return <span class="progress-preview">
    <span class="progress-bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={snapshot.percent} aria-valuetext={`${snapshot.percent}%${label ? ` · ${label}` : ''}`}>
      {snapshot.segments.map((segment, index) => <span key={index} class={`progress-segment stage-${['spec_writing', 'coding', 'review'].includes(segment.stage) ? segment.stage : 'other'}`} style={{ width: `${segment.width}%` }} />)}
    </span>
    <span class="progress-caption"><span>{snapshot.percent}%{label && ` · ${label}`}</span><time dateTime={new Date(snapshot.updatedAt).toISOString()}>{formatDate(new Date(snapshot.updatedAt), { hour: 'numeric', minute: '2-digit' })}</time></span>
  </span>;
}
