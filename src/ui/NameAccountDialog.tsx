import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useAccounts, type Accounts } from '../accounts';
import { popOut } from './motion';

/** Names an account in this browser: offered when one is added, and from Settings to rename it. */
export function NameAccountDialog({ accounts }: { accounts: Accounts }) {
  useAccounts(accounts);
  const { naming } = accounts;
  return naming && <NameForm key={naming.id} accounts={accounts} {...naming} />;
}

function NameForm({ accounts, id, added }: { accounts: Accounts; id: string; added: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(() => accounts.name(id));
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => popOut(dialog);
  }, []);
  const done = () => accounts.askName(null);
  return (
    <dialog ref={ref} class="dialog" aria-labelledby="account-name-title" onCancel={(e) => {
      e.preventDefault();
      done();
    }}>
      <h2 id="account-name-title" class="dialog-title">{added ? 'Name this account' : 'Rename account'}</h2>
      <form onSubmit={(e) => {
        e.preventDefault();
        accounts.rename(id, name);
        done();
      }}>
        <label class="account-name">
          <span>Account name</span>
          <input type="text" value={name} autocomplete="off" onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <p class="dialog-text">This name is shown in your account list in this browser.</p>
        <button type="submit" class="btn btn--block">Save</button>
      </form>
      {!added && <button type="button" class="btn btn--bordered btn--block" onClick={done}>Cancel</button>}
    </dialog>
  );
}
