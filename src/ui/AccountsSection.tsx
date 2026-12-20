import { useEffect, useRef, useState } from 'preact/hooks';
import { useAccounts, withAccount } from '../accounts';
import type { Config } from '../config';
import type { AccountSwitch } from './App';
import { Icon } from './Icon';

/** Settings › Accounts, as the iPhone app lists them: the open one, the others, and adding one. */
export function AccountsSection({ config, current, accountSwitch, onSignOut }: {
  config: Config;
  current: string;
  accountSwitch: AccountSwitch;
  onSignOut: (id: string) => void;
}) {
  const { accounts, switchTo } = accountSwitch;
  useAccounts(accounts);
  const [menu, setMenu] = useState<string | null>(null);
  // How many messages wait in each changes while the person is elsewhere.
  useEffect(() => {
    const read = () => { if (document.visibilityState === 'visible') void accounts.refresh(); };
    read();
    document.addEventListener('visibilitychange', read);
    return () => document.removeEventListener('visibilitychange', read);
  }, [accounts]);
  const ids = accounts.list?.map((a) => a.id) ?? [];
  if (!ids.includes(current)) ids.unshift(current);
  return (
    <section class="group" aria-labelledby="g-accounts">
      <h2 id="g-accounts" class="label group-title">Accounts</h2>
      {ids.map((id) => {
        const name = accounts.name(id);
        const open = id === current;
        const waiting = open ? 0 : accounts.list?.find((a) => a.id === id)?.waiting;
        return (
          <div class="grow account" key={id} data-testid="account">
            <button type="button" class="account-open" aria-current={open ? 'true' : undefined} disabled={open} onClick={() => switchTo(id)}>
              <Icon name={open ? 'check' : 'user'} />
              <span class="grow-l">
                <span class="account-name-l">{name}</span>
                <span class="account-status">{open ? 'Current' : 'Connected'}</span>
              </span>
              {!!waiting && <span class="pill">{waiting} waiting</span>}
            </button>
            <AccountMenu name={name} open={menu === id} setOpen={(to) => setMenu(to ? id : null)}>
              <button type="button" onClick={() => { setMenu(null); accounts.askName(id); }}>Rename</button>
              {config.signOutPath && <button type="button" onClick={() => { setMenu(null); onSignOut(id); }}>Sign out</button>}
              {config.accountUrl && (
                <a href={withAccount(`${config.accountUrl.split('?')[0]}delete`, id)} target="_blank" rel="noopener" onClick={() => setMenu(null)}>
                  Delete Hosted Account <Icon name="ext" />
                </a>
              )}
            </AccountMenu>
          </div>
        );
      })}
      {/* Only once the list has been read: that read is what keeps this account signed in. */}
      {accounts.list && config.addAccountPath && (
        <a class="grow" href={config.addAccountPath} onClick={() => accounts.adding()}>
          <Icon name="plus" />
          <span class="grow-l">Sign in to another account</span>
          <span class="grow-v"><Icon name="chev" /></span>
        </a>
      )}
    </section>
  );
}

function AccountMenu({ name, open, setOpen, children }: {
  name: string; open: boolean; setOpen: (open: boolean) => void; children: import('preact').ComponentChildren;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      opener.current?.focus();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <div class="account-menu" ref={ref}>
      <button ref={opener} type="button" class="icon-btn" aria-label={`Actions for ${name}`} aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="dots" />
      </button>
      {open && <div class="account-actions">{children}</div>}
    </div>
  );
}
