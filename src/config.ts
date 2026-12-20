// Deployment configuration. Every address is a path on the hosted origin the
// page is served from, so nothing here names a host. A deployment can override
// any value by serving a `config.json` next to the page.

export interface Flags {
  /** The web client itself. Off for customers until the release: the page
   * shows a short "coming soon" note linking to Connections and opens no
   * connection. A tester can turn it on
   * in their own browser with `#preview` (and off with `#preview-off`). */
  webClient: boolean;
  /** Chat files: attach, upload and download (contract D-7). Off until the
   * Server's browser file routes are live. Off shows a file's name and size
   * only and offers no attach control (D-7f). */
  attachments: boolean;
  /** Custom answer forms (attention-client.ui/1). Off offers the plain Reply
   * and No comment, and says the custom screen is not shown. */
  answerForms: boolean;
  /** Group FYI messages in their dedicated Inbox list. On by default; a
   * deployment can turn it off in its config.json. */
  fyiInbox?: boolean;
  /** The Progress page and its main-list entry, and Seen (viewed) kept apart
   * from Acknowledged. Off keeps Progress in the FYI lists and today's Seen. */
  progressSeen?: boolean;
  /** Opt-in notifications. Requires the Server browser push capability. */
  browserPush?: boolean;
  /** Answer entered drafts from ranked waiting questions with one Send. */
  waitingQuestions?: boolean;
  /** Several Hosted accounts signed in at once, with a switcher in Settings.
   * Needs the Server's and Hosted's parts. A self-hosted Server never turns it on. */
  severalAccounts?: boolean;
  /** Images and document cards placed in message and Chat text by an
   * attachment:N reference, and placing one from the chat composer. Needs the
   * Server's features.message_files. */
  inlineFiles?: boolean;
}

export interface Config {
  /** Path of Harklight client API v2 on this origin. */
  apiPath: string;
  /** Server path that ends the sign-in and the hosted account session (F-2). */
  signOutPath: string;
  /** Server page to open when the sign-in has ended, so the Server's own
   * redirect to hosted sign-in applies (A-3). */
  sessionEndedPath: string;
  /** Hosted sign-in that keeps the accounts already signed in. */
  addAccountPath: string;
  /** Hosted account page for plan and billing (E-1). Each link below may be
   * empty: a deployment without that page (a self-hosted Server has no
   * hosted account page) hides the row that leads to it. */
  accountUrl: string;
  /** Hosted plan and billing page. Null, empty or an empty accountUrl (a self-hosted
   * Server has no hosted account) hides the Plan and billing row. */
  billingUrl: string | null;
  /** The Server's Components page: how to connect an agent (E-1). */
  componentsPath: string;
  /** Optional same-origin data endpoint for the integrated agent setup page. */
  connectAgentContentPath: string;
  /** The Server's Connections page (E-1, E-3). */
  devicesPath: string;
  /** JSON read of the signed-in account's display name (E-1, contract Q2):
   * an authenticated GET answering {"display_name": ...}. */
  accountInfoPath: string;
  /** JSON read of what Settings may offer this person beyond the basics: an
   * authenticated GET answering {"admin_url": "/account/..." | null}. When
   * set and the answer is a path under /account/, Settings shows an Admin
   * button in its header. Null, empty or an empty accountUrl (a self-hosted Server has no hosted account) skips
   * the read; any error or sign-in refusal shows nothing. */
  webSettingsPath: string | null;
  flags: Flags;
}

export const DEFAULT_CONFIG: Config = {
  apiPath: '/v2',
  signOutPath: '/sign-out',
  sessionEndedPath: '/devices',
  addAccountPath: '/account/sign-in?add=1',
  accountUrl: '/account/',
  billingUrl: '/account/billing',
  componentsPath: '/components',
  connectAgentContentPath: '',
  devicesPath: '/connections',
  accountInfoPath: '/api/profile',
  webSettingsPath: '/account/web-settings.json',
  flags: { webClient: false, attachments: false, answerForms: false, fyiInbox: true, progressSeen: false, browserPush: false, waitingQuestions: false, severalAccounts: false, inlineFiles: false },
};

export function mergeConfig(base: Config, override: unknown): Config {
  if (!override || typeof override !== 'object') return base;
  const o = override as Record<string, unknown>;
  const out: Config = { ...base, flags: { ...base.flags } };
  for (const key of Object.keys(base) as (keyof Config)[]) {
    if (key === 'flags') continue;
    const v = o[key];
    if (typeof v === 'string' || (v === null && (key === 'webSettingsPath' || key === 'billingUrl'))) {
      (out as unknown as Record<string, string | null>)[key] = v;
    }
  }
  const flags = o.flags;
  if (flags && typeof flags === 'object') {
    for (const key of Object.keys(base.flags) as (keyof Flags)[]) {
      const v = (flags as Record<string, unknown>)[key];
      if (typeof v === 'boolean') out.flags[key] = v;
    }
  }
  return out;
}

export async function loadConfig(): Promise<Config> {
  try {
    // config.json sits next to the built files, under the build's base path.
    const res = await fetch(`${import.meta.env.BASE_URL}config.json`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return DEFAULT_CONFIG;
    return mergeConfig(DEFAULT_CONFIG, await res.json());
  } catch {
    return DEFAULT_CONFIG;
  }
}

const PREVIEW_KEY = 'harklight.preview';

/**
 * A per-browser preview for the web client, custom forms, chat files and FYI Inbox.
 */
export function applyPreview(config: Config, hash: string, storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Config {
  if (hash === '#preview') storage.setItem(PREVIEW_KEY, '1');
  if (hash === '#preview-off') storage.removeItem(PREVIEW_KEY);
  if (storage.getItem(PREVIEW_KEY) !== '1') return config;
  return { ...config, flags: { ...config.flags, webClient: true, answerForms: true, attachments: true, fyiInbox: true } };
}

const PROBE_ORIGIN = 'https://origin.invalid';
// Characters a browser strips or rewrites while parsing a URL, plus backslash,
// which it reads as a slash: a value carrying any of them is ambiguous.
const AMBIGUOUS_URL = /[\u0000-\u0020\u007f\\]/;

/** True only for a root-relative path that the browser resolves on this origin. */
export function sameOriginPath(url: unknown): url is string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || AMBIGUOUS_URL.test(url)) return false;
  // Resolve against the page that will use it; tests without a page use a stand-in.
  const origin = typeof location === 'undefined' ? PROBE_ORIGIN : location.origin;
  try {
    return new URL(url, origin).origin === origin;
  } catch {
    return false;
  }
}

/** True only for an absolute https URL with nothing a browser would rewrite. */
export function httpsUrl(url: unknown): url is string {
  if (typeof url !== 'string' || AMBIGUOUS_URL.test(url)) return false;
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/** An address without its query: the account a page is for is named there. */
const pathOf = (url: string) => url.split('?')[0];

export function integratedAgentSetup(config: Config): boolean {
  return pathOf(config.componentsPath) === '/connect-agent' && sameOriginPath(config.connectAgentContentPath);
}

/** Agent setup is a hosted account page (such as /account/agents): it opens
 * in the same tab, and the first-agent prompt records its outcome there. */
export function accountAgentSetup(config: Config): boolean {
  return !!config.accountUrl && sameOriginPath(config.accountUrl) && sameOriginPath(config.componentsPath) &&
    pathOf(config.componentsPath).startsWith(pathOf(config.accountUrl));
}
