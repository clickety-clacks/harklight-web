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
export function morph(target: Target, from: Snap | null, kind: 'chat' | 'answer'): (() => void) | undefined {
  const find = typeof target === 'function' ? target : () => target;
  const first = find();
  if (!first || typeof first.animate !== 'function') return;
  const fresh = from && Date.now() - from.at < 20000;
  if (reducedMotion()) return void fade(first, token('--hk-motion-reduced', 200));
  const start = first.getBoundingClientRect();
  if (!fresh || !start.width || !start.height) return void fade(first, token('--hk-motion-answer', 420));
  const duration = token(kind === 'chat' ? '--hk-motion-chat' : '--hk-motion-answer', kind === 'chat' ? 700 : 440);
  const easing = ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const textOf = (el: HTMLElement) => el.querySelector<HTMLElement>(kind === 'chat' ? '.turn-text' : '.an-text') ?? el;

  const ghost = document.createElement('div');
  ghost.className = 'hk-morph-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = from.text;
  ghost.append(label);
  // A formatted bubble: the copy carries the bubble's own formatting, so its
  // words do not change when it lands.
  if (kind === 'chat') {
    const shown = textOf(first);
    if (shown.textContent !== from.text || shown.childElementCount) label.replaceChildren(...Array.from(shown.childNodes, (n) => n.cloneNode(true)));
  }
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
  // An answer's box goes inside the message, so its theme variables (the type's colours) apply to what it says.
  ((kind === 'answer' ? first.closest('.detail') : null) ?? first.closest('dialog') ?? document.body).append(ghost);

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
  // A written, grouped or form answer: the card says something else than the box it grows out of. The box changes to
  // the card's words and check on the way, so nothing is swapped when it lands.
  const said = kind === 'answer' ? first.querySelector<HTMLElement>('.an-text') : null;
  const words = document.createElement('div');
  let shownSaid = '';
  // The card may still be filling in (a form's pictures and picks come after its "Answered"): the copy follows it.
  const say = (el: HTMLElement | null) => {
    const now = el?.querySelector<HTMLElement>('.an-text');
    if (!now) return;
    const width = `${now.getBoundingClientRect().width}px`;
    if (now.innerHTML === shownSaid && words.style.width === width) return;
    shownSaid = now.innerHTML;
    const copy = copyOf(now);
    Object.assign(copy.style, { margin: '0', font: getComputedStyle(now).font });
    words.style.width = width;
    words.replaceChildren(copy);
  };
  if (said) {
    const card = first.getBoundingClientRect();
    words.style.gridArea = '1 / 1';
    say(first);
    ghost.style.display = 'grid';
    ghost.style.alignContent = 'start';
    ghost.style.justifyContent = 'start';
    label.style.gridArea = '1 / 1';
    ghost.append(words);
    const fading = { duration: duration * 0.55, easing: 'linear', fill: 'both' as const };
    label.animate([{ opacity: 1 }, { opacity: 0 }], fading);
    words.animate([{ opacity: 0 }, { opacity: 1 }], fading);
    const check = first.querySelector<HTMLElement>('.an-check');
    if (check) {
      const c = check.getBoundingClientRect();
      const bw = parseFloat(getComputedStyle(first).borderTopWidth) || 0;
      const tick = copyOf(check);
      Object.assign(tick.style, { position: 'absolute', margin: '0', left: `${c.left - card.left - bw}px`, top: `${c.top - card.top - bw}px` });
      // Its colour comes from the message's type, which the box outside the message does not have.
      const icon = tick.querySelector<SVGElement>('svg');
      if (icon) icon.style.color = getComputedStyle(check.querySelector('svg')!).color;
      ghost.append(tick);
      tick.animate([{ opacity: 0 }, { opacity: 1 }], fading);
    }
  }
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
    if (said) say(el);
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
      el.querySelectorAll<HTMLElement>('.who, .turn-st').forEach(fadeIn);
    }
  };
  run.onfinish = finish;
  run.oncancel = finish;
  const guard = setTimeout(finish, duration + 800); // never left hidden
  return finish;
}

/** What the picked answer looked like (and the options beside it) just before the answer was taken. */
export interface AnswerSnap {
  at: number;
  box: HTMLElement; // a copy of the picked option, spinner and all
  rect: DOMRect;
  label: DOMRect | null;
  mark: DOMRect | null;
  /** Padding and border together, side by side, as the option had them where it was. */
  inset: number[];
  others: { node: HTMLElement; rect: DOMRect }[];
}

function copyOf(el: HTMLElement): HTMLElement {
  const c = el.cloneNode(true) as HTMLElement;
  c.removeAttribute('id');
  c.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  c.removeAttribute('disabled');
  c.setAttribute('inert', '');
  c.setAttribute('aria-hidden', 'true');
  return c;
}

/** The picked option inside its group, as it looks now. Null when the answer is not a plain option. */
export function snapAnswer(chosen: HTMLElement | null | undefined): AnswerSnap | null {
  if (!chosen || !chosen.classList.contains('choice')) return null;
  const group = chosen.closest('[role="radiogroup"]');
  const rect = chosen.getBoundingClientRect();
  if (!group || !rect.width) return null;
  // Only the plain options (label and mark) morph this way; others (custom forms) use the simple morph.
  if (!chosen.querySelector('.choice-text') || !chosen.querySelector('.spinner, .mark')) return null;
  // The group's items; the picked one may sit inside a wrapper.
  const mine = [...group.children].find((n) => n === chosen || n.contains(chosen));
  const others = [...group.children]
    .filter((n): n is HTMLElement => n instanceof HTMLElement && n !== mine)
    .map((n) => ({ node: copyOf(n), rect: n.getBoundingClientRect() }));
  const cs = getComputedStyle(chosen);
  return {
    inset: ['Top', 'Right', 'Bottom', 'Left'].map((side) => parseFloat(cs[`padding${side}` as 'paddingTop']) + parseFloat(cs[`border${side}Width` as 'borderTopWidth'])),
    at: Date.now(),
    box: copyOf(chosen),
    rect,
    label: chosen.querySelector('.choice-text')?.getBoundingClientRect() ?? null,
    mark: chosen.querySelector('.spinner, .mark')?.getBoundingClientRect() ?? null,
    others,
  };
}

/**
 * The picked option becomes the answered card as one continuous change: the
 * option itself travels and reshapes, its label glides to the card's label
 * (never jumping first), its spinner turns into the check in place, and the
 * other options fade and shrink away. The real card stays hidden until it lands.
 */
export function morphAnswer(card: HTMLElement, a: AnswerSnap): (() => void) | undefined {
  if (typeof card.animate !== 'function') return;
  if (reducedMotion()) return void fade(card, token('--hk-motion-reduced', 200));
  const check = card.querySelector<HTMLElement>('.an-check');
  const text = card.querySelector<HTMLElement>('.an-text');
  if (Date.now() - a.at > 20000 || !check || !text || !a.label || !a.mark) return void fade(card, token('--hk-motion-answer', 440));
  const duration = token('--hk-motion-answer', 440);
  const easing = ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)');
  const layer = document.createElement('div');
  layer.className = 'hk-morph-layer';
  layer.setAttribute('aria-hidden', 'true');

  const px = (r: DOMRect) => ({ left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  const box = a.box;
  box.classList.remove('choice--dim');
  box.classList.add('hk-ans-box');
  Object.assign(box.style, px(a.rect), { position: 'fixed', margin: '0' });
  const label = box.querySelector<HTMLElement>('.choice-text');
  const oldMark = box.querySelector<HTMLElement>('.spinner, .mark');
  if (!label || !oldMark) return void fade(card, token('--hk-motion-answer', 440));
  const mark = a.mark;
  const tick = check.cloneNode(true) as HTMLElement;
  tick.removeAttribute('role');
  Object.assign(tick.style, {
    position: 'absolute', margin: '0', opacity: '0',
  }); // placed below, once the copy is in the page and its border can be read
  box.append(tick);
  layer.append(box);
  const others = a.others.map(({ node, rect }) => {
    Object.assign(node.style, px(rect), { position: 'fixed', margin: '0' });
    layer.append(node);
    return node;
  });
  card.style.visibility = 'hidden';
  active++;
  // Inside the message, so its theme variables (the type's colours) apply to the copies.
  (card.closest('.detail') ?? card.closest('dialog') ?? document.body).append(layer);
  // Out of its frame the copy can take a border the option did not have (an option with a note): the padding
  // gives that back, so its label and mark start, and land, exactly where they are measured from.
  const own = getComputedStyle(box);
  const border = parseFloat(own.borderTopWidth) || 0;
  Object.assign(tick.style, { left: `${mark.left + mark.width / 2 - 9 - a.rect.left - border}px`, top: `${mark.top + mark.height / 2 - 9 - a.rect.top - border}px` });
  box.style.padding = a.inset.map((v, i) => `${v - (parseFloat(own[`border${['Top', 'Right', 'Bottom', 'Left'][i]}Width` as 'borderTopWidth']) || 0)}px`).join(' ');

  // Where each moving part ends up, from the card as it is now.
  const end = () => {
    if (!card.isConnected) return null;
    const r = card.getBoundingClientRect();
    const cs = getComputedStyle(card);
    const t = text.getBoundingClientRect();
    const tc = getComputedStyle(text);
    const c = check.getBoundingClientRect();
    return {
      box: { ...px(r), borderColor: cs.borderTopColor, borderRadius: cs.borderTopLeftRadius, backgroundColor: cs.backgroundColor },
      label: { transform: `translate(${t.left - (r.left + (a.label!.left - a.rect.left))}px, ${t.top - (r.top + (a.label!.top - a.rect.top))}px)` },
      face: { fontWeight: tc.fontWeight, fontSize: tc.fontSize, lineHeight: tc.lineHeight, color: tc.color },
      mark: { transform: `translate(${c.left + c.width / 2 - (mark.left + mark.width / 2) - (r.left - a.rect.left)}px, ${c.top + c.height / 2 - (mark.top + mark.height / 2) - (r.top - a.rect.top)}px)` },
      tick: { transform: `translate(${c.left + c.width / 2 - (mark.left + mark.width / 2) - (r.left - a.rect.left)}px, ${c.top + c.height / 2 - (mark.top + mark.height / 2) - (r.top - a.rect.top)}px)` },
    };
  };
  // Explicit starting values: read from the copies as they stand, so nothing depends on an implicit start.
  const bcs = getComputedStyle(box);
  const face = label.querySelector<HTMLElement>('.ti') ?? label; // the element that carries the weight
  const lcs = getComputedStyle(face);
  const boxFrom = { ...px(a.rect), borderColor: bcs.borderTopColor, borderRadius: bcs.borderTopLeftRadius, backgroundColor: bcs.backgroundColor };
  const labelFrom = { transform: 'none' };
  const faceFrom = { fontWeight: lcs.fontWeight, fontSize: lcs.fontSize, lineHeight: lcs.lineHeight, color: lcs.color };
  const e0 = end()!;
  const opts = { duration, easing, fill: 'forwards' as const };
  type Ends = NonNullable<ReturnType<typeof end>>;
  const slide = (el: HTMLElement, to: Keyframe) => el.animate([{ transform: 'none' }, to], opts);
  const parts: { anim: Animation; pick: (e: Ends) => Keyframe; from?: Keyframe }[] = [
    { anim: box.animate([boxFrom, e0.box], opts), pick: (e) => e.box, from: boxFrom },
    { anim: label.animate([labelFrom, e0.label], opts), pick: (e) => e.label, from: labelFrom },
    { anim: face.animate([faceFrom, e0.face], opts), pick: (e) => e.face, from: faceFrom },
    { anim: slide(oldMark, e0.mark), pick: (e) => e.mark, from: { transform: 'none' } },
    { anim: slide(tick, e0.tick), pick: (e) => e.tick, from: { transform: 'none' } },
  ];
  oldMark.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.55, easing: 'linear', fill: 'forwards' });
  tick.animate([{ opacity: 0 }, { opacity: 1 }], { duration: duration * 0.55, easing: 'linear', fill: 'forwards' });
  label.querySelectorAll<HTMLElement>('.de').forEach((n) => n.animate([{ opacity: 1 }, { opacity: 0 }], { duration: duration * 0.4, fill: 'forwards' }));
  for (const n of others) {
    n.animate([{ transform: 'scale(1)' }, { opacity: 0, transform: 'scale(0.96)' }], { duration: duration * 0.4, easing: 'ease-out', fill: 'forwards' });
  }

  let last = JSON.stringify(e0);
  let done = false;
  let raf = 0;
  const follow = () => {
    if (done) return;
    const e = end();
    if (e) {
      const key = JSON.stringify(e);
      if (key !== last) {
        last = key;
        for (const { anim, pick, from } of parts) (anim.effect as KeyframeEffect).setKeyframes([from ?? {}, pick(e)]);
      }
    }
    raf = requestAnimationFrame(follow);
  };
  raf = requestAnimationFrame(follow);
  const finish = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    clearTimeout(guard);
    card.style.visibility = '';
    layer.remove();
    active--;
  };
  parts[0].anim.onfinish = finish;
  parts[0].anim.oncancel = finish;
  const guard = setTimeout(finish, duration + 800);
  return finish;
}

/**
 * A message that arrives while the chat is open rises into its place from the
 * composer and fades in as it goes: the real element itself, no copy, nothing
 * hidden by state that can be left behind (the animation ends on its own, even
 * in a background tab). The list is already at the bottom, so the final place
 * is where it ends up.
 */
/**
 * Where the content of a chat list really ends. A message that is moving in
 * makes the list taller while it moves, so this reads the layout, which
 * ignores transforms, and never the list's scroll height.
 */
function contentBottom(list: HTMLElement): number {
  const last = list.lastElementChild as HTMLElement | null;
  if (!last) return list.scrollHeight;
  return last.offsetTop + last.offsetHeight + parseFloat(getComputedStyle(list).paddingBottom || '0');
}

/** The reader is at the bottom of the list, measured from the layout now. */
export const atBottom = (list: HTMLElement) => contentBottom(list) - list.scrollTop - list.clientHeight < 48;

/** `top`: the first agent message that arrived since the reader last scrolled or sent: the history does not pass its top. `read`: for a reader who has scrolled up, the turn at the top of the view and how far into it that is, as a share of its height. */
const watched = new WeakMap<HTMLElement, { at: boolean; w: number; h: number; top?: HTMLElement; read?: { el: HTMLElement; into: number } }>();

/** The space between turns: what shows above a message whose top is at the top of the view. */
const GAP = 8;

/**
 * Where the history goes when it goes to its end: the end, or sooner the top of an arrived message that does not fit,
 * so it is read from its start. A message held back until the person's own has landed is not there yet.
 */
function restingPlace(list: HTMLElement): number {
  const end = Math.max(0, contentBottom(list) - list.clientHeight);
  const top = watched.get(list)?.top;
  if (!top?.isConnected) return end;
  const at = Math.max(0, top.offsetTop - GAP);
  if (at >= end) return end;
  // Not shown yet, and it will not fit: stop where the person's own message ends, above it.
  if (heldGo.length) return Math.min(end, Math.max(0, top.offsetTop - GAP + parseFloat(getComputedStyle(list).paddingBottom || '0') - list.clientHeight));
  return at;
}

/** Part of an arrived message is still below the view, which stays where it is. */
function cutOff(list: HTMLElement): boolean {
  const top = watched.get(list)?.top;
  return !!top?.isConnected && !heldGo.length && top.offsetTop - GAP < contentBottom(list) - list.clientHeight - 2;
}

/** The history does not pass the top of an arrived message. */
export const stopped = (list: HTMLElement) => !!watched.get(list)?.top?.isConnected;

function reading(list: HTMLElement) {
  const el = ([...list.children] as HTMLElement[]).find((c) => c.offsetTop + c.offsetHeight > list.scrollTop);
  return el && { el, into: (list.scrollTop - el.offsetTop) / el.offsetHeight };
}

/**
 * The browser's scroll anchoring is off while the reader is at the end: after the list has grown taller (the keyboard
 * closing) it moves the history by itself as a message is added, a snap where the glide should be. It stays on for a
 * reader who has scrolled up, whom it keeps in place while older pages load or a message above them changes.
 */
const anchoring = (list: HTMLElement, atEnd: boolean) => { list.style.overflowAnchor = atEnd ? 'none' : ''; };

/**
 * Keep the reader's place when the list itself changes size. At the bottom they
 * stay at the bottom (the field growing, the window or keyboard resizing, the
 * phone turning); only their own scroll away takes them off it. Scrolled up,
 * a change of width rewraps the text, so the turn they were reading is put back
 * at the top of the view (the browser's scroll anchoring does not cover that).
 */
export function followBottom(list: HTMLElement): () => void {
  const s: NonNullable<ReturnType<typeof watched.get>> = { at: atBottom(list), w: list.clientWidth, h: list.clientHeight };
  watched.set(list, s);
  // With the taller of the height last seen and the height now: a resize the observer has not reported yet must not read
  // as a scroll away, whether the list shrank, or grew and so had its scroll position cut back. A scroll in a frame where
  // the width changed is the rewrapped layout's, not the reader's.
  const onScroll = () => {
    if (gliding.has(list) || (s.w && list.clientWidth !== s.w)) return; // no width yet: the dialog is not shown
    // The reader moved: it is theirs now. (A list still where this code put it has not been moved, whatever has been added under it since.)
    if (s.top && !unmoved(list) && Math.abs(list.scrollTop - restingPlace(list)) > 2) s.top = undefined;
    s.at = !cutOff(list) && contentBottom(list) - list.scrollTop - Math.max(s.h, list.clientHeight) < 48;
    anchoring(list, s.at || !!s.top);
    s.read = s.at || s.top ? undefined : reading(list);
  };
  anchoring(list, s.at);
  list.addEventListener('scroll', onScroll, { passive: true });
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    const rewrapped = list.clientWidth !== s.w;
    if (!rewrapped && list.clientHeight === s.h) return;
    s.w = list.clientWidth;
    s.h = list.clientHeight;
    if (gliding.has(list)) return; // a glide in progress keeps aiming at the bottom, wherever it now is
    if (s.at || s.top) toBottom(list);
    else if (rewrapped && s.read?.el.isConnected) list.scrollTop = s.read.el.offsetTop + s.read.into * s.read.el.offsetHeight;
  }) : null;
  ro?.observe(list);
  return () => { list.removeEventListener('scroll', onScroll); ro?.disconnect(); watched.delete(list); };
}

/**
 * Whether the reader was at the bottom before whatever just happened. The list
 * shrinking under them (a resize not yet seen) does not take them off the bottom;
 * otherwise the layout is measured now, so a scroll whose event has not fired yet counts.
 */
export function following(list: HTMLElement): boolean {
  if (gliding.has(list)) return true; // on its way to the bottom
  const s = watched.get(list);
  if (s && (list.clientHeight !== s.h || list.clientWidth !== s.w)) return s.at;
  return !cutOff(list) && contentBottom(list) - list.scrollTop - list.clientHeight < 48;
}

/** Show the end of the list, as the layout has it, or the top of an arrived message that does not fit. */
export const toBottom = (list: HTMLElement) => {
  list.scrollTop = restingPlace(list);
  put.set(list, list.scrollTop);
};

/** Where this code last put each history. A history somewhere else was moved by the person. */
const put = new WeakMap<HTMLElement, number>();
const unmoved = (list: HTMLElement) => Math.abs(list.scrollTop - (put.get(list) ?? Number.NaN)) <= 2;

const gliding = new WeakMap<HTMLElement, Waiter[]>();
/** The history is gliding to the bottom now. */
export const isGliding = (list: HTMLElement) => gliding.has(list);

/** A CSS cubic-bezier() as a function of progress; linear when it cannot be read. */
function bezier(spec: string): (t: number) => number {
  const m = /cubic-bezier\(\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)/.exec(spec);
  if (!m) return (t) => t;
  const [x1, y1, x2, y2] = m.slice(1).map(Number);
  const at = (a: number, b: number, u: number) => 3 * a * (1 - u) * (1 - u) * u + 3 * b * (1 - u) * u * u + u * u * u;
  return (x) => {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

/** Called when the glide has opened the room asked for (`over` false: the history is still moving on) or has ended; `cancelled` when the person's scroll took over. */
type Reached = (cancelled: boolean, over: boolean) => void;
type Waiter = { cb: Reached; reach: number };

/**
 * Scroll the list to its bottom as a glide instead of a snap. The end is read
 * from the layout on every frame; when it moves (something arrived, the field
 * grew) the glide carries on from where the history is, at the speed it has,
 * toward the new end: no step and no stop. A caller's `done` runs as soon as the
 * history has reached the bottom as it was when the caller asked, which is
 * before the glide ends if more has arrived since; so a message never waits for
 * the ones after it. It runs with `cancelled` when the person's own scroll took
 * over, which stops the glide at once. A glide that is already running is joined.
 * Returns false when there is nothing to travel (the space is already there) or
 * motion is reduced: the caller then acts now.
 */
export function glideBottom(list: HTMLElement, ms: number, easing: string, done?: Reached): boolean {
  const running = gliding.get(list);
  if (running) {
    if (done) running.push({ cb: done, reach: restingPlace(list) });
    return true;
  }
  const end = () => restingPlace(list);
  let from = list.scrollTop;
  let to = end();
  if (reducedMotion() || typeof requestAnimationFrame !== 'function' || to - from <= 0.5) return false;
  const waiters: Waiter[] = done ? [{ cb: done, reach: to }] : [];
  gliding.set(list, waiters);
  const f = bezier(easing);
  const floor = Math.min(ms, token('--hk-motion-glide', 250));
  let t0 = performance.now();
  let dur = ms;
  let v0 = 0; // px per ms the history had when the current leg began
  let speed = 0; // px per ms now
  let first = true; // the first leg follows the glide's own curve; later ones continue at the speed the history had
  let last = t0;
  let raf = 0;
  let over = false;
  let guard = 0;
  let set = from; // where this glide last put the list: anywhere else is the person's own scroll
  // Only a real scroll by the person wins: the wheel, a touch that moves, scroll keys aimed at the history or the page
  // (not a button or a field), and dragging the scrollbar (seen below as the list being somewhere this glide did not put it).
  const onPerson = () => finish(true);
  const onKey = (e: KeyboardEvent) => {
    if (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(e.key)) return;
    const t = e.target as HTMLElement | null;
    if (t === document.body || t === document.documentElement || t === list || (t && list.contains(t) && !t.closest('button, a, input, textarea, select, summary, [contenteditable], [role="button"]'))) finish(true);
  };
  const finish = (cancelled: boolean) => {
    if (over) return;
    over = true;
    cancelAnimationFrame(raf);
    clearTimeout(guard);
    list.removeEventListener('wheel', onPerson);
    list.removeEventListener('touchmove', onPerson);
    document.removeEventListener('keydown', onKey);
    gliding.delete(list);
    if (!cancelled && list.isConnected) {
      toBottom(list);
      const s = watched.get(list);
      if (s) s.at = !cutOff(list);
      anchoring(list, true);
    }
    for (const w of waiters.splice(0)) w.cb(cancelled, true);
  };
  const armGuard = () => {
    clearTimeout(guard);
    guard = window.setTimeout(() => finish(false), dur + 400); // a tab in the background does not run frames
  };
  const tick = (now: number) => {
    if (!list.isConnected) return finish(true);
    if (Math.abs(list.scrollTop - set) > 2) return finish(true);
    const e = end();
    if (Math.abs(e - to) > 0.5) {
      dur = Math.max(dur - (last - t0), floor);
      from = set;
      t0 = last; // the leg starts where the history was last drawn, so this very frame already moves on
      to = e;
      v0 = speed;
      first = false;
      armGuard();
    }
    const p = Math.max(0, Math.min(1, (now - t0) / dur));
    if (p >= 1) return finish(false);
    let pos: number;
    if (first) pos = from + (to - from) * f(p);
    else {
      // Cubic Hermite: starts at the speed the history had, comes to rest at the end.
      const p2 = p * p;
      const p3 = p2 * p;
      pos = (2 * p3 - 3 * p2 + 1) * from + (p3 - 2 * p2 + p) * dur * v0 + (-2 * p3 + 3 * p2) * to;
      pos = Math.max(set, Math.min(pos, to)); // forward only, never past the end
    }
    list.scrollTop = pos;
    put.set(list, list.scrollTop);
    if (now > last) speed = (list.scrollTop - set) / (now - last);
    last = now;
    set = list.scrollTop;
    for (const w of waiters.filter((x) => set >= x.reach - 0.5)) {
      waiters.splice(waiters.indexOf(w), 1);
      w.cb(false, false);
    }
    raf = requestAnimationFrame(tick);
  };
  anchoring(list, true); // it would move the history under the glide, which reads that as the person's own scroll
  list.addEventListener('wheel', onPerson, { passive: true });
  list.addEventListener('touchmove', onPerson, { passive: true });
  document.addEventListener('keydown', onKey);
  armGuard();
  raf = requestAnimationFrame(tick);
  return true;
}

/** Your own send: the history glides to the bottom while the prompt flies, ending together. */
export function followSend(list: HTMLElement): void {
  const s = watched.get(list);
  if (s) s.top = undefined; // your own message goes to the end
  if (!glideBottom(list, token('--hk-motion-chat', 700), ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)'))) toBottom(list);
}

/**
 * An agent message that arrives in an open chat comes on screen like a sent one,
 * only transparent at first. It is one object: the real element, moved with a
 * transform and faded with opacity, no copy. Its top starts at the bottom edge of
 * the list (where the field is), where the list clips it, so it never shows over
 * the field; it travels from there to its place. Messages arriving together use
 * the first one's distance. If the person's own message is still flying, it keeps
 * its place unseen until that lands. A reader who is not at the bottom, measured
 * when it is let go, gets the quiet fade in place and is not moved. Never left
 * transparent or displaced: it ends plain, and is cancelled if the animation
 * does not run (a tab in the background).
 */
export function riseIn(el: HTMLElement, place: 'rise' | 'fade' = 'rise'): void {
  const list = el.closest<HTMLElement>('.turns');
  if (typeof el.animate !== 'function') {
    if (place === 'rise' && list) toBottom(list); // no motion at all: the reader at the bottom still follows
    return;
  }
  // The first to arrive since the reader last scrolled or sent is the one not to pass, however far apart they come.
  const s = list && watched.get(list);
  if (s && place === 'rise' && !s.top?.isConnected) s.top = el;
  const go = (held: boolean) => {
    
    if (!el.isConnected) return;
    el.style.visibility = '';
    // A reader who was at the bottom and has not scrolled still is, whatever was held back below; one who scrolled up (the list is not where we put it) is not pulled down.
    if (place === 'fade' || !list || (held && !following(list) && !unmoved(list))) return fade(el, token('--hk-motion-reduced', 200));
    if (reducedMotion()) {
      toBottom(list); // no travel: the history just follows, as it always did
      return fade(el, token('--hk-motion-reduced', 200));
    }
    const rise = (over = true) => {
      // The same place the list's own scroll takes it to, so it makes no second move (a glide still going on to more that arrived carries on itself).
      if (over) toBottom(list);
      if (arriveDy === null) {
        arriveDy = list.getBoundingClientRect().bottom - el.getBoundingClientRect().top;
        queueMicrotask(() => { arriveDy = null; });
      }
      const dy = arriveDy;
      if (dy <= 0) return fade(el, token('--hk-motion-reduced', 200));
      const duration = token('--hk-motion-chat', 700);
      const common = { duration, fill: 'backwards' as const };
      el.dataset.rising = '';
      const runs = [
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { ...common, easing: ease('--hk-ease-morph', 'cubic-bezier(0.22, 1, 0.36, 1)') }),
        el.animate([{ opacity: 0 }, { opacity: 1 }], { ...common, easing: 'ease-out' }),
      ];
      const end = () => { delete el.dataset.rising; };
      void Promise.allSettled(runs.map((r) => r.finished)).then(end);
      setTimeout(() => { runs.forEach((r) => r.cancel()); end(); }, duration + 600);
    };
    // First the history glides up to open the space (the message keeps its place, unseen), then the message rises into it.
    const glide = glideBottom(list, token('--hk-motion-glide', 250), ease('--hk-ease-glide', 'cubic-bezier(0.45, 0, 0.55, 1)'), (cancelled, over) => {
      if (!el.isConnected) return;
      el.style.visibility = '';
      if (cancelled) fade(el, token('--hk-motion-reduced', 200)); // the person took over the scroll
      else rise(over);
    });
    if (glide) el.style.visibility = 'hidden';
    else rise();
  };
  if (!morphing()) return go(false);
  el.style.visibility = 'hidden';
  heldGo.push(() => go(true));
  if (heldGo.length > 1) return; // one wait for all that are held; they are let go together
  const until = Date.now() + 2500;
  const wait = () => {
    if (morphing() && Date.now() <= until) return void requestAnimationFrame(wait);
    const run = heldGo.splice(0);
    for (const f of run) f(); // together, so they share the first one's distance and keep their spacing
  };
  requestAnimationFrame(wait);
}

const heldGo: (() => void)[] = [];

let arriveDy: number | null = null;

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
