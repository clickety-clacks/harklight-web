import { useEffect, useState } from 'preact/hooks';
import { accountAgentSetup, integratedAgentSetup, type Config } from '../config';
import type { ConnectionState } from '../state/types';
import { Icon } from './Icon';
import { useAccounts, withAccount, type Accounts } from '../accounts';
import { AccountsSection } from './AccountsSection';
import type { AccountSwitch } from './App';
import { SignOutDialog } from './SignOutDialog';
import { BrowserPushSettings } from './BrowserPushSettings';

const STATUS_TEXT: Record<ConnectionState, string> = {
  connecting: 'Connecting',
  connected: 'Connected',
  reconnecting: 'Reconnecting',
  ended: 'Signed out',
  inactive: 'Account inactive',
  failed: 'Not connected',
};

export async function fetchWebSettings(path: string | null, fetcher: typeof fetch = fetch): Promise<{
  admin_url?: unknown;
  first_agent_prompt?: unknown;
  first_agent_prompt_csrf_token?: unknown;
} | null> {
  if (!path) return null;
  try {
    const res = await fetcher(path, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

/** The Admin address the hosted account offers this person, when it is a
 * same-origin path under /account/; null for anything else or any failure. */
export async function fetchAdminUrl(path: string | null, fetcher: typeof fetch = fetch): Promise<string | null> {
  const url = (await fetchWebSettings(path, fetcher))?.admin_url;
  if (typeof url !== 'string' || !url.startsWith('/account/') || url.startsWith('//') || url.includes('\\')) return null;
  return url;
}

function signOutText(accounts: Accounts, id: string) {
  const others = accounts.list!.filter((a) => a.id !== id);
  const name = accounts.name(id);
  return {
    title: `Sign out of ${name}?`,
    text: `You will stop getting messages for ${name} in this browser. ${others.length === 1 ? accounts.name(others[0].id) : 'Your other accounts'} and your iPhone stay signed in.`,
  };
}

// Settings, as the browser contract lists them (E-1): the account name, plan
// and billing on the hosted account page, connection status, Devices, how to
// connect an agent, and Sign out. Nothing the iPhone app lacks (E-2).
export function Settings(props: {
  config: Config;
  displayName: string | null;
  connection: ConnectionState;
  onBack: () => void;
  onConnectAgent?: (event: MouseEvent) => void;
  onSignOut: () => void | Promise<void>;
  account?: string | null;
  accountSwitch?: AccountSwitch;
}) {
  const { config, displayName, connection } = props;
  const account = props.account ?? null;
  const accounts = props.accountSwitch?.accounts;
  useAccounts(accounts);
  const name = account && accounts ? accounts.name(account) : null;
  const several = !!accounts?.several;
  /** The account being signed out of, or true where the site holds only one. */
  const [asking, setAsking] = useState<string | true | null>(null);
  const [adminUrl, setAdminUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetchAdminUrl(config.accountUrl ? config.webSettingsPath : null).then((url) => {
      if (live) setAdminUrl(url);
    });
    return () => {
      live = false;
    };
  }, [config.accountUrl, config.webSettingsPath]);
  const ok = connection === 'connected';
  return (
    <div class="page" data-screen>
      <header class="page-head">
        <button type="button" class="icon-btn" onClick={props.onBack} aria-label="Back to inbox">
          <Icon name="back" />
        </button>
        <h1 class="page-title">Settings</h1>
        {adminUrl && (
          <a class="icon-btn page-head-admin" href={withAccount(adminUrl, account)} target="_blank" rel="noopener" aria-label="Admin" title="Admin">
            <Icon name="shield" />
          </a>
        )}
      </header>
      <main class="page-main">
        {account && props.accountSwitch && (
          <AccountsSection config={config} current={account} accountSwitch={props.accountSwitch} onSignOut={setAsking} />
        )}
        <section class="group" aria-label="Account">
          {name && <h2 class="label group-title">{name}</h2>}
          {config.accountUrl ? (
            <a class="grow" href={config.accountUrl} target="_blank" rel="noopener">
              <Icon name="user" />
              <span class="grow-l">Account</span>
              <span class="grow-v">
                {name ? '' : displayName ?? ''} <Icon name="ext" />
              </span>
            </a>
          ) : (
            <div class="grow">
              <Icon name="user" />
              <span class="grow-l">Account</span>
              <span class="grow-v">{displayName ?? ''}</span>
            </div>
          )}
          {config.accountUrl && config.billingUrl && (
            <a class="grow" href={config.billingUrl} target="_blank" rel="noopener">
              <Icon name="card" />
              <span class="grow-l">Plan and billing</span>
              <span class="grow-v">
                <Icon name="ext" />
              </span>
            </a>
          )}
        </section>
        <section class="group" aria-labelledby="g-conn">
          <h2 id="g-conn" class="label group-title">
            Connection
          </h2>
          <div class="grow">
            <span class="grow-l">Connection status</span>
            <span class="grow-v">
              <span class={ok ? 'pill pill--ok' : 'pill'} data-testid="connection-status">
                {STATUS_TEXT[connection]}
              </span>
            </span>
          </div>
          {config.devicesPath && (
            <a class="grow" href={config.devicesPath}>
              <Icon name="phone" />
              <span class="grow-l">Connections</span>
              <span class="grow-v">
                <Icon name="chev" />
              </span>
            </a>
          )}
          {config.componentsPath && (
            <a class="grow" href={config.componentsPath} target={integratedAgentSetup(config) || accountAgentSetup(config) ? undefined : "_blank"} rel="noopener"
              onClick={props.onConnectAgent}>
              <span class="grow-l">Connect an agent</span>
              <span class="grow-v">
                <Icon name="ext" />
              </span>
            </a>
          )}
        </section>
        {config.flags.browserPush && <BrowserPushSettings apiPath={config.apiPath} accounts={accounts?.list?.map((a) => a.id) ?? [account]} />}
        {config.signOutPath && (
          <button type="button" class="btn btn--bordered btn--block" onClick={() => setAsking(account ?? true)}>
            {several ? `Sign out of ${name}` : 'Sign out'}
          </button>
        )}
      </main>
      {asking && <SignOutDialog action={asking === true ? config.signOutPath : withAccount(config.signOutPath, asking)}
        {...(several && accounts && asking !== true ? signOutText(accounts, asking) : {})}
        onCancel={() => setAsking(null)}
        onSubmit={() => {
          if (asking !== true) {
            accounts?.rename(asking, '');
            return Promise.resolve(props.accountSwitch?.clearDraft(asking)).then(() => {
              if (asking === account) return props.onSignOut();
            });
          }
          return props.onSignOut();
        }} />}
    </div>
  );
}
