// The digest list's choice between full message bodies and five lines, and the
// move from one to the other: visible bodies change height while the reader's
// place stays put, as in the iPhone and iPad app.
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { reducedMotion } from './motion';

const KEY = 'harklight.fyi-compress-messages';
const DURATION = 350;

function remembered(): boolean {
  try { return localStorage.getItem(KEY) === 'true'; } catch { return false; }
}

interface Place { anchor: HTMLElement; offset: number; height: number; bodies: Map<HTMLElement, number> }

const top = (list: HTMLElement) => list.querySelector('.fyi-toolbar')!.getBoundingClientRect().bottom;

/** What the reader is looking at: the first message that starts in the upper
 * half of the list, else the one they are part way through. */
function place(list: HTMLElement): Place | null {
  const from = top(list);
  const middle = (from + list.getBoundingClientRect().bottom) / 2;
  const items = [...list.querySelectorAll<HTMLElement>('.fyi-item')];
  const anchor = items.find((item) => {
    const y = item.getBoundingClientRect().top;
    return y >= from - 1 && y < middle;
  }) ?? items.find((item) => item.getBoundingClientRect().bottom > from);
  if (!anchor) return null;
  const rect = anchor.getBoundingClientRect();
  const bodies = new Map([...list.querySelectorAll<HTMLElement>('.row-body')].map((b) => [b, b.getBoundingClientRect().height]));
  return { anchor, offset: rect.top - from, height: rect.height, bodies };
}

export function useDigestLines(list: RefObject<HTMLElement | null>) {
  const [compressed, setCompressed] = useState(remembered);
  const before = useRef<Place | null>(null);
  const running = useRef<Animation[]>([]);

  const toggle = () => {
    // Read before stopping a change still under way, so a second tap starts from what is on screen.
    before.current = list.current && place(list.current);
    for (const animation of running.current.splice(0)) animation.cancel();
    try { localStorage.setItem(KEY, String(!compressed)); } catch { /* The choice lasts for this page. */ }
    setCompressed(!compressed);
  };

  useLayoutEffect(() => {
    const el = list.current;
    const was = before.current;
    before.current = null;
    if (!el || !was) return;
    for (const body of was.bodies.keys()) delete body.dataset.resizing;
    // This places the reader itself; the browser's own scroll anchoring would move them again.
    el.style.overflowAnchor = 'none';
    const rect = was.anchor.getBoundingClientRect();
    // A message they were part way into and that got shorter is shown from its start.
    const offset = was.offset < 0 && rect.height < was.height ? 0 : was.offset;
    el.scrollTop += rect.top - top(el) - offset;

    if (!reducedMotion()) {
      const view = el.getBoundingClientRect();
      // Measure them all first: each animation changes where the rest sit.
      const moving = [...was.bodies].map(([body, from]) => ({ body, from, now: body.getBoundingClientRect() }))
        // Only what is on screen travels; a message above it would push the reader around.
        .filter(({ body, from, now }) => Math.abs(now.height - from) > 1 && now.top < view.bottom && now.top + Math.max(from, now.height) > view.top
          && (body.closest('.fyi-item') === was.anchor || now.top >= was.anchor.getBoundingClientRect().top));
      for (const { body, from, now } of moving) {
        if (typeof body.animate !== 'function') continue;
        // The whole text stays while it closes, and is cut to five lines at the end.
        body.dataset.resizing = '';
        const animation = body.animate([{ height: `${from}px` }, { height: `${now.height}px` }], { duration: DURATION, easing: 'ease-in-out' });
        animation.onfinish = () => { delete body.dataset.resizing; };
        running.current.push(animation);
      }
    }
    requestAnimationFrame(() => { el.style.overflowAnchor = ''; });
  }, [compressed]);

  return { compressed, toggle };
}

/** Three lines when messages are cut short, five when they are whole. */
export function DigestLinesIcon({ compressed }: { compressed: boolean }) {
  const lines = compressed ? [7.5, 11, 14.5] : [4, 7.5, 11, 14.5, 18];
  return (
    <svg class="icon" viewBox="0 0 22 22" data-lines={lines.length} aria-hidden="true">
      <path d={lines.map((y) => `M3 ${y}h16`).join('')} fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
    </svg>
  );
}
