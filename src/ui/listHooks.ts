import { useCallback, useRef } from 'preact/hooks';
import { useDateBoundary } from './useDateBoundary';

/** Stable event identity with the latest navigation/action closure. */
export function useEvent<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const current = useRef(fn);
  current.current = fn;
  return useCallback((...args: A) => current.current(...args), []);
}

/** Pass shared date/preference refreshes through the row memo boundary, even
 * when a resumed page's locale or time zone changes on the same local date. */
export function useDateKey(): string {
  const tick = useDateBoundary();
  return `${new Date().toDateString()}:${tick}`;
}
