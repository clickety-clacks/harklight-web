import { expect, it } from 'vitest';
import { fetchAdminUrl } from '../../src/ui/Settings';

const adminUrl = (admin_url: string, status = 200) =>
  fetchAdminUrl('/account/web-settings.json', async () => Response.json({ admin_url }, { status }));

it('accepts an Admin link only under the local account path', async () => {
  expect(await adminUrl('/account/invites')).toBe('/account/invites');
  for (const url of ['https://evil.example/account/x', '//evil.example/account/x', '/other', '/account']) {
    expect(await adminUrl(url)).toBeNull();
  }
});

it('ignores the Admin link on a sign-in refusal', async () => {
  expect(await adminUrl('/account/invites', 401)).toBeNull();
});
