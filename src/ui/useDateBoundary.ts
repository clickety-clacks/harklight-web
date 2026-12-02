import { useEffect, useState } from 'preact/hooks';
import { checkDateFormatEnvironment, refreshDateFormats } from '../state/date-format';

// All mounted date panes share one clock and preference invalidation. A pane
// subscribes independently so sibling panes and saved history also refresh.
const listeners = new Set<() => void>();
let tick = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(): void {
  clearTimeout(timer);
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  timer = setTimeout(boundary, midnight.getTime() - now.getTime());
}
function boundary(): void {
  // The system zone or locale can change without a focus/resume event.
  checkDateFormatEnvironment();
  updateLabels();
}
function updateLabels(): void {
  tick++;
  for (const listener of listeners) listener();
  schedule();
}
function refresh(): void {
  refreshDateFormats();
  updateLabels();
}
function visible(): void {
  if (document.visibilityState === 'visible') refresh();
}

/** A shared boundary/resume tick, also usable by memoized date renderers. */
export function useDateBoundary(): number {
  const [value, update] = useState(tick);
  useEffect(() => {
    const listener = () => update(tick);
    listeners.add(listener);
    if (listeners.size === 1) {
      schedule();
      window.addEventListener('focus', refresh);
      window.addEventListener('pageshow', refresh);
      document.addEventListener('visibilitychange', visible);
    }
    listener();
    return () => {
      listeners.delete(listener);
      if (listeners.size) return;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', visible);
      refreshDateFormats();
    };
  }, []);
  return value;
}
