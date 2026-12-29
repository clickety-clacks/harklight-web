import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

// The frame has an opaque origin. Inline code works, but resources and connections
// cannot leave the document. This policy precedes all sender-provided markup.
const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

function documentFor(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}"><style>
    :root { color-scheme: dark; color: #FAF6E9; font: 16px/1.6 system-ui, sans-serif; }
    @media (prefers-color-scheme: light) { :root { color-scheme: light; color: #351F37; } }
    body { margin: 0; display: flow-root; overflow-wrap: anywhere; }
  </style><script>
    (() => {
      let queued = false;
      function measure() {
        queued = false;
        if (document.body) parent.postMessage({ type: 'harklight:inline-height', height: Math.ceil(Math.max(document.body.getBoundingClientRect().height, document.body.scrollHeight)) }, '*');
      }
      function schedule() {
        if (!queued) { queued = true; requestAnimationFrame(measure); }
      }
      addEventListener('DOMContentLoaded', () => {
        new ResizeObserver(schedule).observe(document.body);
        new MutationObserver(schedule).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
        schedule();
      });
      addEventListener('load', schedule);
      addEventListener('resize', schedule);
    })();
  </script></head><body>${html}</body></html>`;
}

export function InlineHtml({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(32);
  const srcDoc = useMemo(() => documentFor(html), [html]);
  useEffect(() => {
    setHeight(32);
    function resize(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow || event.data?.type !== 'harklight:inline-height') return;
      const next = event.data.height;
      if (typeof next === 'number' && Number.isFinite(next)) setHeight(Math.max(32, Math.min(800, next)));
    }
    window.addEventListener('message', resize);
    return () => window.removeEventListener('message', resize);
  }, [srcDoc]);
  return <iframe ref={frame} class="inline-html" title="Message HTML" sandbox="allow-scripts"
    srcDoc={srcDoc} style={{ height: `${height}px` }} />;
}
