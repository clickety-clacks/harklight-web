import { useEffect, useState } from 'preact/hooks';
import { refreshDateFormats } from '../state/date-format';

/** Refresh relative labels at local midnight, including 23/25-hour DST days,
 * and after a suspended/background page returns. One timer per visible pane. */
export function useDateBoundary(): void {
  const [, update] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      clearTimeout(timer);
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    const refresh = () => {
      refreshDateFormats();
      update((n) => n + 1);
      schedule();
    };
    const visible = () => { if (document.visibilityState === 'visible') refresh(); };
    schedule();
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    document.addEventListener('visibilitychange', visible);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);
}
