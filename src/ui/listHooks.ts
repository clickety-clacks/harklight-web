import { useCallback, useEffect, useRef, useState } from 'preact/hooks';

/** Stable event identity with the latest navigation/action closure. */
export function useEvent<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const current = useRef(fn);
  current.current = fn;
  return useCallback((...args: A) => current.current(...args), []);
}

/** Memoized rows still refresh their friendly date labels at local midnight. */
export function useDateKey() {
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const now = new Date();
      setDay(now.toDateString());
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, midnight.getTime() - now.getTime());
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refresh); };
  }, []);
  return day;
}

