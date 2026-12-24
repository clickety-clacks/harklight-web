/**
 * Keeps the colour the browser draws above the page (the status bar strip of
 * a Home Screen app, and Safari's top bar tint) the same as the surface at the
 * top of the screen: the inbox, a message in its kind's tint, Chat, a full
 * page. It is written to the theme-color meta and to the root background, and
 * read again whenever the page changes, a screen finishes sliding in, the
 * window resizes or the light/dark appearance changes.
 */
export function followTopColor(doc: Document = document) {
  const win = doc.defaultView!;
  let meta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = 'theme-color';
    doc.head.append(meta);
  }
  const canvas = doc.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return;

  /** The surfaces read last with no modal dialog open: what a dialog's backdrop
   * dims. Kept as elements, so their colour is read again when it changes, as
   * with the light/dark appearance. */
  let under: Element[] = [];
  /** The background layers at the top centre of the screen, topmost first, down to the first opaque one. */
  const layers = () => {
    const x = Math.floor(win.innerWidth / 2);
    const found: string[] = [];
    const hit: Element[] = [];
    for (const el of doc.elementsFromPoint(x, 0)) {
      const box = el.getBoundingClientRect();
      // A modal dialog hit outside its box is its backdrop. The page under it
      // is inert and can't be hit, so the backdrop dims the colour read before it opened.
      if (el instanceof HTMLDialogElement && el.matches(':modal') && (box.top > 0 || box.bottom <= 0 || x < box.left || x >= box.right)) {
        found.push(win.getComputedStyle(el, '::backdrop').backgroundColor);
        for (const below of under.filter((e) => e.isConnected)) found.push(win.getComputedStyle(below).backgroundColor);
        return found;
      }
      const color = win.getComputedStyle(el).backgroundColor;
      found.push(color);
      hit.push(el);
      if (alpha(color) === 255) break;
    }
    under = hit;
    return found;
  };
  const alpha = (color: string) => {
    g.clearRect(0, 0, 1, 1);
    g.fillStyle = color;
    g.fillRect(0, 0, 1, 1);
    return g.getImageData(0, 0, 1, 1).data[3];
  };
  const sample = () => {
    const found = layers();
    g.clearRect(0, 0, 1, 1);
    for (const color of found.reverse()) {
      g.fillStyle = color;
      g.fillRect(0, 0, 1, 1);
    }
    const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
    return a ? `rgb(${r}, ${gr}, ${b})` : null;
  };

  let queued = false;
  const update = () => {
    queued = false;
    const color = sample();
    if (!color) return;
    if (meta.content !== color) meta.content = color;
    if (doc.documentElement.style.backgroundColor !== color) doc.documentElement.style.backgroundColor = color;
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    win.requestAnimationFrame(update);
  };

  new win.MutationObserver(schedule).observe(doc.documentElement, {
    subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open'],
  });
  doc.addEventListener('animationend', schedule, true);
  doc.addEventListener('transitionend', schedule, true);
  win.addEventListener('resize', schedule);
  win.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', schedule);
  schedule();
}
