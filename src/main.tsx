import '@fontsource/fraunces/300.css';
import '@fontsource/fraunces/400.css';
import './ui/theme.css';
import './ui/app.css';
import { render } from 'preact';
import { accountConfig, accountFetch, accountInAddress, Accounts, withAccount } from './accounts';
import { clearAddAccountDraft, holdAddAccountDrafts, takeAddAccountDrafts } from './addAccountDrafts';
import { applyPreview, loadConfig, type Config } from './config';
import { V2Session, type EventSourceLike } from './v2/session';
import { registerEveryAccount, takeNotificationIntent, updatePushWorker } from './v2/browserPush';
import { Store } from './state/store';
import { App, appMemory, NotYet, type AccountSwitch } from './ui/App';
import { NotConnected } from './ui/NotConnected';
import { setProgressPage } from './state/inbox';
import { followTopColor } from './ui/topColor';

const root = () => document.getElementById('app')!;

followTopColor();

/** One account's messages, connection and unsent text in this tab. Null: the only account. */
function openAccount(deployment: Config, account: string | null, ended: (config: Config) => void) {
  const config = account ? accountConfig(deployment, account) : deployment;
  const store = new Store();
  const request = accountFetch(account);
  // Harklight client API v2: fetch reads, one change feed, idempotent writes.
  const session = new V2Session({
    config,
    store,
    account,
    fetch: request,
    // Same origin: the sign-in cookie goes with it.
    eventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
    onSessionEnded: () => ended(config),
  });
  if (config.accountInfoPath) {
    request(config.accountInfoPath, { credentials: 'same-origin', redirect: 'manual' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && typeof j.display_name === 'string') store.update((s) => (s.displayName = j.display_name));
      })
      .catch(() => undefined);
  }
  return { account, config, store, session, memory: appMemory() };
}

type Opened = ReturnType<typeof openAccount>;

async function main() {
  let config = await loadConfig();
  const named = accountInAddress();
  try {
    config = applyPreview(config, location.hash, localStorage);
  } catch {
    // Storage can be unavailable; the flag then stays as configured.
  }
  if (location.hash === '#preview' || location.hash === '#preview-off') history.replaceState(history.state, '', location.pathname + location.search);
  // Typing #preview on an already open page changes only the hash; reload so it applies.
  window.addEventListener('hashchange', () => {
    if (location.hash === '#preview' || location.hash === '#preview-off') location.reload();
  });
  if (!config.flags.webClient) {
    // Off: no connection, no actions; only a notice.
    render(<NotYet config={config} />, root());
    return;
  }
  setProgressPage(!!config.flags.progressSeen);
  if (config.flags.browserPush) void updatePushWorker();
  let notificationIntent = config.flags.browserPush ? takeNotificationIntent() : null;
  let explicitSignIn = !!notificationIntent;
  // Without a sign-in the person goes to hosted sign-in (A-3).
  const onSessionEnded = (at: Config) => {
    if (!explicitSignIn) location.assign(at.sessionEndedPath);
  };
  let shown: Opened | undefined;
  const draw = (now: Opened, accountSwitch?: AccountSwitch) => render(
    <App key={now.account ?? ''} config={now.config} store={now.store} session={now.session}
      account={now.account} accountSwitch={accountSwitch} memory={now.memory}
      notificationIntent={notificationIntent}
      onNotificationSettled={(needsSignIn) => { explicitSignIn = needsSignIn; }} />, root());
  window.addEventListener('online', () => shown?.session.nudge());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') shown?.session.nudge(true);
  });

  const accounts = new Accounts(`${config.apiPath}/browser-accounts`);
  const discovery = await accounts.refresh();
  if (!named && discovery === 'single-account') {
    const only = shown = openAccount(config, null, onSessionEnded);
    only.session.start();
    draw(only);
    return;
  }
  if (discovery !== 'listed') {
    // Older Servers may ignore the account selector entirely.
    render(<NotConnected />, root());
    return;
  }

  const opening = named ?? accounts.lastUsed();
  if (!opening) {
    location.assign(config.addAccountPath);
    return;
  }
  if (!named) {
    history.replaceState(history.state, '', withAccount(location.pathname + location.search + location.hash, opening));
  }
  const memories = await takeAddAccountDrafts();
  window.addEventListener('pageshow', (event) => {
    // Back may restore this document with its original drafts still in memory.
    if (event.persisted) {
      accounts.cancelAdding();
      void takeAddAccountDrafts();
    }
  });

  const opened = new Map<string, Opened>();
  const show = (id: string) => {
    if (shown?.account === id) return;
    if (shown) {
      shown.session.pause();
      // Opened once: coming back to this account does not open it again.
      notificationIntent = null;
    }
    const held = opened.get(id);
    const now = shown = held ?? openAccount(config, id, onSessionEnded);
    opened.set(id, now);
    if (held) held.session.resume();
    else {
      now.memory = memories.get(id) ?? now.memory;
      memories.set(id, now.memory);
      now.session.start();
    }
    accounts.open(id);
    draw(now, accountSwitch);
  };
  let adding = false;
  const accountSwitch: AccountSwitch = {
    accounts,
    addAccount: async (path) => {
      if (adding || !accounts.current) return;
      adding = true;
      try {
        await holdAddAccountDrafts(accounts.current, memories);
      } catch {
        // Storage can be disabled. Signing in is still possible.
      } finally {
        adding = false;
      }
      accounts.adding();
      location.assign(path);
    },
    switchTo: (id) => {
      explicitSignIn = false;
      history.pushState({ selected: null, tab: 'inbox' }, '', withAccount('/inbox', id));
      show(id);
    },
    clearDraft: (id) => {
      memories.delete(id);
      opened.delete(id);
      return clearAddAccountDraft(id);
    },
  };
  const title = () => {
    document.title = accounts.several ? `${accounts.name(accounts.current!)} · Harklight` : 'Harklight';
  };
  // Back and Forward can reach a page of another account.
  window.addEventListener('popstate', () => {
    const id = accountInAddress();
    if (id) show(id);
  });
  show(opening);
  accounts.subscribe(title);
  title();
  accounts.nameAdded();
  if (config.flags.browserPush && accounts.several) void registerEveryAccount(config.apiPath, accounts.list!.map((a) => a.id));
}

void main();
