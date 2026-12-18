import { useLayoutEffect, useRef } from 'preact/hooks';
import { popOut } from './motion';

export function FirstAgentDialog({ href, onOpen, onDismiss }: { href: string; onOpen: (event: MouseEvent) => void; onDismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => popOut(dialog);
  }, []);
  return (
    <dialog ref={ref} class="dialog" aria-labelledby="first-agent-title" onCancel={(event) => {
      event.preventDefault();
      onDismiss();
    }}>
      <h2 id="first-agent-title" class="dialog-title">Connect your first agent</h2>
      <a class="btn btn--block" href={href} onClick={onOpen}>Connect an agent</a>
      <button type="button" class="btn btn--bordered btn--block" onClick={onDismiss}>Not now</button>
    </dialog>
  );
}
