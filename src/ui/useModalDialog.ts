import { useLayoutEffect, useRef } from 'preact/hooks';
import { popOut } from './motion';

export function useModalDialog() {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => popOut(dialog);
  }, []);
  return ref;
}
