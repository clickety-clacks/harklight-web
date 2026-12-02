import { options, type VNode } from 'preact';

/** Observe actual component invocations without changing product components. */
export function trackRenders() {
  const hooks = options as typeof options & { __r?: (vnode: VNode) => void };
  const previous = hooks.__r;
  let counts: Record<string, number> = {};
  hooks.__r = vnode => {
    if (typeof vnode.type === 'function') {
      const name = vnode.type.name;
      counts[name] = (counts[name] ?? 0) + 1;
    }
    previous?.(vnode);
  };
  return {
    get counts() { return counts; },
    count: (name: string) => counts[name] ?? 0,
    reset: () => { counts = {}; },
    stop: () => { hooks.__r = previous; },
  };
}
