import { useModalDialog } from './useModalDialog';

export function FirstAgentDialog({ href, onOpen, onDismiss }: { href: string; onOpen: (event: MouseEvent) => void; onDismiss: () => void }) {
  const ref = useModalDialog();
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
