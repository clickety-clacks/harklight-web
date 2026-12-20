import { useLayoutEffect, useRef } from 'preact/hooks';
import { popOut } from './motion';

// Sign out asks first. The form posts to the Server's sign-out seam (F-2),
// which ends both this browser's sign-in and its hosted account session and
// lands on the hosted signed-out page.
export function SignOutDialog({
  action,
  title = 'Sign out of Harklight?',
  text = 'You will stop getting messages in this browser. Your iPhone stays signed in.',
  onCancel,
  onSubmit,
}: {
  action: string;
  title?: string;
  text?: string;
  onCancel: () => void;
  /** Called before the form posts. A pending focus report can briefly delay it. */
  onSubmit: () => void | Promise<void>;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const cancel = () => {
    if (!submitting.current) onCancel();
  };
  useLayoutEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => popOut(d);
  }, []);
  return (
    <dialog
      ref={ref}
      class="dialog"
      aria-labelledby="signout-title"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <h2 id="signout-title" class="dialog-title">
        {title}
      </h2>
      <p class="dialog-text">{text}</p>
      <form method="post" action={action} onSubmit={(e) => {
        if (submitting.current) {
          e.preventDefault();
          return;
        }
        const pending = onSubmit();
        if (!pending) return;
        e.preventDefault();
        submitting.current = true;
        const form = e.currentTarget;
        const post = () => form.submit();
        void pending.then(post, post);
      }}>
        <input type="hidden" name="confirm" value="sign_out" />
        <button type="submit" class="btn btn--block">
          Sign out
        </button>
      </form>
      <button type="button" class="btn btn--bordered btn--block" onClick={cancel}>
        Cancel
      </button>
    </dialog>
  );
}
