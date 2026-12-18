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

let active = 0;
/** A morph is running: the real element is held hidden until the ghost lands on it. */
export const morphing = () => active > 0;

type Target = HTMLElement | null | (() => HTMLElement | null);

/**
 * The element `from` described turns into its final form: one outlined ghost
 * travels from the old control's size, place and look to the target's, while
 * the real target stays hidden. When the ghost lands, the real one is shown and
 * the ghost removed in the same step, so exactly one of them is ever visible.
 * The target is followed every frame (it may scroll, resize, or be replaced by
 * the settled version of itself), and is always revealed at the end, on cancel
 * and on timeout.
 */
export function morph(target: Target, from: Snap | null, kind: 'chat' | 'answer'): void {
  const find = typeof target === 'function' ? target : () => target;
  const first = find();
  if (!first || typeof first.animate !== 'function') return;
  const fresh = from && Date.now() - from.at < 20000;
  if (reducedMotion()) return fade(first, token('--hk-motion-reduced', 200));
  const start = first.getBoundingClientRect();
  if (!fresh || !start.width || !start.height) return fade(first, token('--hk-motion-answer', 420));
  const duration = token(kind === 'chat' ? '--hk-motion-chat' : '--hk-motion-answer', kind === 'chat' ? 550 : 440);
  const easing = ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const textOf = (el: HTMLElement) => el.querySelector<HTMLElement>(kind === 'chat' ? '.turn-text' : '.an-text') ?? el;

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

  let cur: HTMLElement | null = null;
  const hold = (el: HTMLElement | null) => {
    if (el === cur) return;
    if (cur) cur.style.visibility = '';
    cur = el;
    if (cur) cur.style.visibility = 'hidden';
  };
  hold(first); // before the first paint: the caller runs in a layout effect
  active++;
  (first.closest('dialog') ?? document.body).append(ghost);

  // Where the ghost must end up: the target's rect and look, with its text
  // landing exactly where the real text is.
  let last = '';
  let run: Animation;
  const frames = () => {
    const el = cur;
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const t = textOf(el).getBoundingClientRect();
    const bw = parseFloat(cs.borderTopWidth) || 0;
    const tc = getComputedStyle(textOf(el));
    return {
      fontWeight: tc.fontWeight, color: tc.color,
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
      borderColor: cs.borderTopColor, borderWidth: cs.borderTopWidth, borderRadius: cs.borderTopLeftRadius, backgroundColor: cs.backgroundColor,
      padding: `${Math.max(0, t.top - r.top - bw)}px ${Math.max(0, r.right - t.right - bw)}px ${Math.max(0, r.bottom - t.bottom - bw)}px ${Math.max(0, t.left - r.left - bw)}px`,
    };
  };
  const first_ = frames()!;
  run = ghost.animate([{}, first_], { duration, easing, fill: 'forwards' });
  last = JSON.stringify(first_);

  let raf = 0;
  let done = false;
  const retarget = () => {
    if (done) return;
    let el = find();
    if (el && el !== cur) hold(el);
    el = cur;
    const f = frames();
    if (f) {
      const key = JSON.stringify(f);
      if (key !== last) {
        last = key;
        (run.effect as KeyframeEffect).setKeyframes([{}, f]);
      }
    }
  };
  const loop = () => {
    retarget();
    if (!done) raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  // A replacement row (the settled turn) is held the moment it is inserted, before any paint.
  const watcher = typeof MutationObserver === 'function' && first.parentElement ? new MutationObserver(retarget) : null;
  watcher?.observe(first.parentElement!, { childList: true });

  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    watcher?.disconnect();
    clearTimeout(guard);
    const el = find() ?? cur;
    hold(null); // show the real one ...
    ghost.remove(); // ... and drop the ghost in the same step
    active--;
    if (el && el.isConnected) {
      el.style.visibility = '';
      el.querySelectorAll<HTMLElement>('.who, .turn-st, .an-check').forEach(fadeIn);
    }
  };
  run.onfinish = finish;
  run.oncancel = finish;
  const guard = setTimeout(finish, duration + 800); // never left hidden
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
