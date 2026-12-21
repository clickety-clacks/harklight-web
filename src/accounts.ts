// The Hosted accounts signed in in this browser. Each tab shows one of them,
// named by `?account=` in its address, and every request the tab makes names
// that account. The Server answers only as the account named, never as another
// one that happens to be signed in.

import { createContext } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Config } from './config';
import { API_VERSION } from './v2/version';

const PARAM = 'account';
const HEADER = 'Harklight-Account';

/** The account the page is drawn for; null while the site holds one account only. */
export const AccountContext = createContext<string | null>(null);

export interface BrowserAccount {
  id: string;
  /** The name on the account itself. */
  displayName: string | null;
  /** What Hosted signed the person in as: their email, or a label. */
  signedInAs: string | null;
  /** Messages waiting there: open, not Progress and not yet seen. Null when not known. */
  waiting: number | null;
}

/** An address, for one account instead of any it names already. */
export function withAccount(address: string, account: string | null | undefined): string {
  if (!account || !address) return address;
  const url = new URL(address, location.origin);
  url.searchParams.set(PARAM, account);
  return address.startsWith('/') ? url.pathname + url.search + url.hash : url.href;
}

export function accountInAddress(): string | null {
  return new URLSearchParams(location.search).get(PARAM) || null;
}

/** `fetch`, naming the account on every request. */
export function accountFetch(account: string | null, fetcher: typeof fetch = (...a) => fetch(...a)): typeof fetch {
  if (!account) return fetcher;
  return (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set(HEADER, account);
    return fetcher(input, { ...init, headers });
  };
}

/** The deployment's addresses, for one account. */
export function accountConfig(config: Config, account: string): Config {
  const to = (path: string) => withAccount(path, account);
  return {
    ...config,
    signOutPath: to(config.signOutPath),
    // Signing in again must not sign out the others, so it goes the way that adds an account.
    sessionEndedPath: to(config.addAccountPath),
    accountUrl: to(config.accountUrl),
    billingUrl: config.billingUrl && to(config.billingUrl),
    componentsPath: to(config.componentsPath),
    connectAgentContentPath: to(config.connectAgentContentPath),
    devicesPath: to(config.devicesPath),
    accountInfoPath: to(config.accountInfoPath),
    webSettingsPath: config.webSettingsPath && to(config.webSettingsPath),
  };
}

// ---------- what this browser keeps ----------

const NAMES = 'harklight.account-names';
const LAST = 'harklight.last-account';
/** Kept by the tab while the person is away signing in to another account. */
const ADDING = 'harklight.adding-account';

function read(storage: () => Storage, key: string): string | null {
  try {
    return storage().getItem(key);
  } catch {
    return null;
  }
}

function write(storage: () => Storage, key: string, value: string | null): void {
  try {
    if (value === null) storage().removeItem(key);
    else storage().setItem(key, value);
  } catch {
    // Without storage the choice lasts for this page only.
  }
}

const local = () => localStorage;
const tab = () => sessionStorage;

function parsed(text: string | null): unknown {
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

const PERSONAL_MAIL = new Set([
  'gmail.com', 'googlemail.com', 'icloud.com', 'me.com', 'mac.com', 'outlook.com', 'hotmail.com',
  'live.com', 'msn.com', 'yahoo.com', 'aol.com', 'proton.me', 'protonmail.com', 'fastmail.com',
  'gmx.com', 'hey.com',
]);
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'or', 'ne']);

function fromEmail(text: string): string | null {
  const at = text.lastIndexOf('@');
  if (at < 1 || at === text.length - 1) return null;
  const mailbox = text.slice(0, at);
  const domain = text.slice(at + 1).toLowerCase();
  if (PERSONAL_MAIL.has(domain)) return mailbox;
  const labels = domain.split('.').filter(Boolean);
  // A country domain can carry a second level (acme.co.uk), so that goes too.
  const country = labels.length > 2 && labels.at(-1)!.length === 2;
  if (labels.length > 1) labels.pop();
  if (country && SECOND_LEVEL.has(labels.at(-1)!)) labels.pop();
  const name = labels.at(-1);
  return name ? name[0].toUpperCase() + name.slice(1) : null;
}

/** The name an account is offered, by the iPhone app's rule. */
export function suggestedName(account: Pick<BrowserAccount, 'signedInAs' | 'displayName'>, others: string[]): string {
  const signedInAs = account.signedInAs?.trim() || null;
  const email = signedInAs ? fromEmail(signedInAs) : null;
  const name = email ?? signedInAs ?? (account.displayName?.trim() || 'Harklight account');
  const taken = others.some((other) => other.toLowerCase() === name.toLowerCase());
  return taken && email ? signedInAs! : name;
}

function readAccount(value: unknown): BrowserAccount | null {
  const a = value as Record<string, unknown> | null;
  if (!a || typeof a.person_id !== 'string' || !a.person_id) return null;
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null);
  return {
    id: a.person_id,
    displayName: text(a.display_name),
    signedInAs: text(a.signed_in_as),
    waiting: Number.isSafeInteger(a.waiting) && (a.waiting as number) >= 0 ? (a.waiting as number) : null,
  };
}

/** Draw again whenever the accounts change. */
export function useAccounts(accounts: Accounts | undefined): void {
  const [, redraw] = useState(0);
  useEffect(() => {
    const draw = () => redraw((n) => n + 1);
    // Catch anything that changed between the first render and subscribing.
    draw();
    return accounts?.subscribe(draw);
  }, [accounts]);
}

/** The signed-in accounts, their names in this browser, and which one this tab shows. */
export class Accounts {
  /** Null until the Server has answered once. */
  list: BrowserAccount[] | null = null;
  current: string | null = null;
  /** The account whose name is being asked for. */
  naming: { id: string; added: boolean } | null = null;
  private names: Record<string, string> = {};
  private listeners = new Set<() => void>();

  constructor(private path: string) {
    this.readNames();
  }

  /** Another tab may have named one since. */
  private readNames(): void {
    const names = parsed(read(local, NAMES));
    if (names && typeof names === 'object' && !Array.isArray(names)) this.names = names as Record<string, string>;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /**
   * Read the list. The read also has the Server keep the newest sign-in under
   * its own account, so a later sign-in does not replace it.
   */
  async refresh(): Promise<'listed' | 'single-account' | 'unavailable'> {
    try {
      const response = await fetch(this.path, {
        credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
        // Shared messages are counted too, for the accounts that have them.
        headers: { accept: 'application/json', 'harklight-api-version': API_VERSION, 'harklight-features': 'shared_messages' },
      });
      const body = await response.json();
      // Standalone disables the route. Older Servers authenticate first, so
      // signed-out and paused sessions can receive their usual v2 refusals.
      if ((response.status === 404 && body?.error === 'not_found') ||
          (response.status === 401 && body?.error === 'unauthorized') ||
          (response.status === 403 && body?.error === 'account_paused')) return 'single-account';
      if (!response.ok || !Array.isArray(body?.accounts)) return 'unavailable';
      const list = (body.accounts as unknown[]).map(readAccount).filter((a): a is BrowserAccount => a !== null);
      if (list.length !== body.accounts.length) return 'unavailable';
      this.readNames();
      this.list = list;
      this.changed();
      return 'listed';
    } catch {
      return 'unavailable';
    }
  }

  get several(): boolean {
    return (this.list?.length ?? 0) > 1;
  }

  name(id: string): string {
    if (this.names[id]) return this.names[id];
    const list = this.list ?? [];
    const account = list.find((a) => a.id === id);
    // Names offered, not chosen, are settled in list order, so two never depend on each other.
    const others: string[] = [];
    for (const a of list) {
      if (a.id === id) break;
      others.push(this.name(a.id));
    }
    for (const a of list) if (a.id !== id && this.names[a.id]) others.push(this.names[a.id]);
    return suggestedName(account ?? { signedInAs: null, displayName: null }, others);
  }

  rename(id: string, name: string): void {
    this.readNames();
    const names = { ...this.names };
    if (name.trim()) names[id] = name.trim();
    else delete names[id];
    this.names = names;
    write(local, NAMES, JSON.stringify(names));
    this.changed();
  }

  /** The account an address without one opens: the last used here, if still signed in. */
  lastUsed(): string | null {
    const last = read(local, LAST);
    return this.list?.find((a) => a.id === last)?.id ?? this.list?.[0]?.id ?? null;
  }

  open(id: string): void {
    this.current = id;
    write(local, LAST, id);
    this.changed();
  }

  /** The person is leaving to sign in to another account. */
  adding(): void {
    write(tab, ADDING, JSON.stringify((this.list ?? []).map((a) => a.id)));
  }

  cancelAdding(): void {
    write(tab, ADDING, null);
  }

  /** Back from signing in: an account added just now asks for its name. */
  nameAdded(): void {
    const before = parsed(read(tab, ADDING));
    this.cancelAdding();
    if (Array.isArray(before) && this.current && !before.includes(this.current)) this.askName(this.current, true);
  }

  askName(id: string | null, added = false): void {
    this.naming = id ? { id, added } : null;
    this.changed();
  }
}
