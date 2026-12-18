// Motion for the web client: one small family, tuned together from the CSS
// custom properties at the top of app.css (--hk-motion-*). Everything here is
// progressive enhancement: it uses the Web Animations API when the browser has
// it, leaves nothing behind when an animation ends or is cut off, and does
// nothing that would block input.

export function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** A duration custom property, in milliseconds. */
function token(name: string, fallback: number): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  return raw.endsWith('ms') || raw.endsWith('px') ? n : n * 1000;
}
function ease(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** What a control looked like before it was replaced, so a later element can grow out of it. */
export interface Snap {
  rect: { left: number; top: number; width: number; height: number };
  css: Record<string, string>;
  text: string;
  at: number;
}

const BOX = ['borderTopColor', 'borderTopWidth', 'borderTopLeftRadius', 'backgroundColor', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const;
const TEXT = ['color', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight'] as const;

export function snap(el: HTMLElement | null | undefined, text?: string): Snap | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const cs = getComputedStyle(el);
  const css: Record<string, string> = {};
  for (const k of [...BOX, ...TEXT]) css[k] = cs[k];
  const value = text ?? (el as HTMLInputElement).value ?? el.textContent ?? '';
  return { rect: { left: r.left, top: r.top, width: r.width, height: r.height }, css, text: value, at: Date.now() };
}

/** Extra info beside a freshly sent message (time, delivery status) fades in: the same short fade, never left hidden. */
export function fadeIn(el: HTMLElement | null): void {
  if (el && typeof el.animate === 'function') fade(el, token('--hk-motion-info', 220));
}

function fade(target: HTMLElement, ms: number) {
  target.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: 'ease-out' });
}

/**
 * The element `from` described grows into `target`'s own size and place: an
 * outline ghost travels there while the real element fades in underneath, so
 * the real one is never moved or hidden by anything that can stay behind.
 */
export function morph(target: HTMLElement, from: Snap | null, kind: 'chat' | 'answer'): void {
  if (typeof target.animate !== 'function') return;
  const fresh = from && Date.now() - from.at < 20000;
  if (reducedMotion()) return fade(target, token('--hk-motion-reduced', 200));
  const to = target.getBoundingClientRect();
  if (!fresh || !to.width || !to.height) return fade(target, token('--hk-motion-answer', 420));
  const duration = token(kind === 'chat' ? '--hk-motion-chat' : '--hk-motion-answer', kind === 'chat' ? 600 : 420);
  const easing = ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const cs = getComputedStyle(target);

  // The real element: invisible for the first half, then in.
  target.animate([{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }], { duration, easing: 'linear', fill: 'backwards' });

  const ghost = document.createElement('div');
  ghost.className = 'hk-morph-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = from.text;
  ghost.append(label);
  const s = from.css;
  Object.assign(ghost.style, {
    left: `${from.rect.left}px`, top: `${from.rect.top}px`, width: `${from.rect.width}px`, height: `${from.rect.height}px`,
    borderColor: s.borderTopColor, borderWidth: s.borderTopWidth, borderRadius: s.borderTopLeftRadius, backgroundColor: s.backgroundColor,
    padding: `${s.paddingTop} ${s.paddingRight} ${s.paddingBottom} ${s.paddingLeft}`,
    color: s.color, fontFamily: s.fontFamily, fontSize: s.fontSize, fontWeight: s.fontWeight, lineHeight: s.lineHeight,
  });
  (target.closest('dialog') ?? document.body).append(ghost);
  const remove = () => ghost.remove();
  const run = ghost.animate(
    [
      {},
      {
        left: `${to.left}px`, top: `${to.top}px`, width: `${to.width}px`, height: `${to.height}px`,
        borderColor: cs.borderTopColor, borderWidth: cs.borderTopWidth, borderRadius: cs.borderTopLeftRadius, backgroundColor: cs.backgroundColor,
        padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
      },
    ],
    { duration, easing, fill: 'forwards' },
  );
  label.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.4, easing: 'ease-out', fill: 'forwards' });
  run.onfinish = remove;
  run.oncancel = remove;
  setTimeout(remove, duration + 400); // never left on screen
}

/** The screen that has just arrived slides in a little from the side it came from. */
export function pushIn(el: HTMLElement | null, dir: 1 | -1): void {
  if (!el || typeof el.animate !== 'function' || reducedMotion()) return;
  const dx = token('--hk-motion-push-distance', 14) * dir;
  el.animate([{ opacity: 0, transform: `translateX(${dx}px)` }, { opacity: 1, transform: 'translateX(0)' }], {
    duration: token('--hk-motion-push', 220),
    easing: ease('--hk-ease-push', 'cubic-bezier(0.22, 1, 0.36, 1)'),
  });
}

/**
 * A dialog being removed pops out: a copy of it, inert and out of the way,
 * scales and fades while the real one goes at once. Called as it unmounts.
 */
export function popOut(dialog: HTMLDialogElement | null): void {
  if (!dialog || typeof dialog.animate !== 'function' || reducedMotion()) return;
  const duration = token('--hk-motion-dialog', 170);
  const scrim = document.createElement('div');
  scrim.className = 'hk-exit-scrim';
  scrim.setAttribute('aria-hidden', 'true');
  scrim.setAttribute('inert', '');
  const copy = dialog.cloneNode(true) as HTMLDialogElement;
  copy.classList.add('hk-exit');
  copy.setAttribute('open', '');
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  scrim.append(copy);
  document.body.append(scrim);
  const done = () => scrim.remove();
  const easing = ease('--hk-ease-pop', 'ease-out');
  copy.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.97)' }], { duration, easing, fill: 'forwards' });
  const a = scrim.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing, fill: 'forwards' });
  a.onfinish = done;
  a.oncancel = done;
  setTimeout(done, duration + 400);
}
