import { useLayoutEffect, useRef, useState } from 'preact/hooks';

export function InlineHtml({ html }: { html: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(32);
  useLayoutEffect(() => {
    setHeight(32);
    function receive(event: MessageEvent) {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.data?.type === 'harklight:inline-ready') {
        frame.current?.contentWindow?.postMessage({ type: 'harklight:inline-content', html }, '*');
      } else if (event.data?.type === 'harklight:inline-height') {
        const next = event.data.height;
        if (typeof next === 'number' && Number.isFinite(next)) setHeight(Math.max(32, Math.min(800, next)));
      }
    }
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, [html]);
  // A separate document gets its own CSP rather than inheriting the app's
  // script-src policy, which intentionally disallows inline scripts.
  return <iframe key={html} ref={frame} class="inline-html" title="Message HTML" sandbox="allow-scripts"
    src="/app/inline-frame.html" style={{ height }} />;
}
