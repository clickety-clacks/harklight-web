import { render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, mergeConfig } from '../../src/config';
import { Settings } from '../../src/ui/Settings';

// Every rendered Settings is unmounted after its test: an unmounted tree runs no
// late effect, so a fetch from an earlier test can't reach a later test's stub.
const mounted: HTMLElement[] = [];
afterEach(() => {
  for (const el of mounted.splice(0)) render(null, el);
});

function shown(overrides: Record<string, string | null>) {
  const el = document.createElement('div');
  mounted.push(el);
  render(
    <Settings config={mergeConfig(DEFAULT_CONFIG, overrides)} displayName="Dana" connection="connected" onBack={() => {}} onSignOut={() => {}} />,
    el,
  );
  return el.textContent ?? '';
}

describe('settings links', () => {
  it('shows every link with the hosted defaults', () => {
    const t = shown({});
    for (const s of ['Plan and billing', 'Connections', 'Connect an agent', 'Sign out']) expect(t).toContain(s);
  });
  it('hides a link whose path a deployment leaves empty', () => {
    const t = shown({ billingUrl: '' });
    expect(t).not.toContain('Plan and billing');
    expect(t).toContain('Connections');
  });
});

async function settled(overrides: Record<string, string | null>) {
  const el = document.createElement('div');
  mounted.push(el);
  render(
    <Settings config={mergeConfig(DEFAULT_CONFIG, overrides)} displayName="Dana" connection="connected" onBack={() => {}} onSignOut={() => {}} />,
    el,
  );
  await new Promise((r) => setTimeout(r, 20));
  return el;
}

function stubFetch(impl: () => Promise<Partial<Response>>) {
  const f = vi.fn(impl);
  vi.stubGlobal('fetch', f);
  return f;
}

const adminLink = (el: HTMLElement) => el.querySelector('a[aria-label="Admin"]');

describe('settings account links', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('links the Account row to the account page in a new tab', async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: null }) }));
    const el = await settled({});
    const row = [...el.querySelectorAll('a')].find((a) => a.textContent?.startsWith('Account'));
    expect(row?.getAttribute('href')).toBe('/account/');
    expect(row?.getAttribute('target')).toBe('_blank');
    expect(el.textContent).toContain('Plan and billing');
  });

  it('links Plan and billing to billingUrl, and hides it when billingUrl is null', async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: null }) }));
    const row = [...(await settled({})).querySelectorAll('a')].find((a) => a.textContent?.includes('Plan and billing'));
    expect(row?.getAttribute('href')).toBe('/account/billing');
    expect([...(await settled({ billingUrl: null })).querySelectorAll('a')].some((a) => a.textContent?.includes('Plan and billing'))).toBe(false);
  });

  it('shows the Admin header button for an invite admin, opening in a new tab', async () => {
    const f = stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: '/account/invites' }) }));
    const el = await settled({});
    const a = adminLink(el);
    expect(a?.getAttribute('href')).toBe('/account/invites');
    expect(a?.getAttribute('target')).toBe('_blank');
    expect(f).toHaveBeenCalledWith('/account/web-settings.json', expect.objectContaining({ credentials: 'same-origin' }));
  });

  it('shows no Admin button when admin_url is null', async () => {
    stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: null }) }));
    expect(adminLink(await settled({}))).toBeNull();
  });

  it('shows no Admin button for an address outside /account/', async () => {
    for (const admin_url of ['https://evil.example/account/x', '//evil.example/account/x', '/other', '/account']) {
      stubFetch(async () => ({ ok: true, json: async () => ({ admin_url }) }));
      expect(adminLink(await settled({}))).toBeNull();
    }
  });

  it('shows no Admin button on 401', async () => {
    stubFetch(async () => ({ ok: false, status: 401, json: async () => ({ admin_url: '/account/invites' }) }));
    const el = await settled({});
    expect(adminLink(el)).toBeNull();
    expect(el.textContent).toContain('Sign out');
  });

  it('shows no Admin button, and still renders, when the fetch fails', async () => {
    stubFetch(async () => {
      throw new Error('network');
    });
    const el = await settled({});
    expect(adminLink(el)).toBeNull();
    expect(el.textContent).toContain('Plan and billing');
  });

  it('does not fetch when webSettingsPath is null', async () => {
    const f = stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: '/account/invites' }) }));
    const el = await settled({ webSettingsPath: null });
    expect(f).not.toHaveBeenCalled();
    expect(adminLink(el)).toBeNull();
  });

  it('self-hosted shape {accountUrl: ""}: no billing row, no admin fetch, Account row is not a link', async () => {
    const f = stubFetch(async () => ({ ok: true, json: async () => ({ admin_url: '/account/invites' }) }));
    const el = await settled({ accountUrl: '' });
    expect(f).not.toHaveBeenCalled();
    expect(adminLink(el)).toBeNull();
    expect(el.textContent).not.toContain('Plan and billing');
    expect([...el.querySelectorAll('a')].some((a) => a.textContent?.startsWith('Account'))).toBe(false);
    expect(el.textContent).toContain('Account');
  });
});
