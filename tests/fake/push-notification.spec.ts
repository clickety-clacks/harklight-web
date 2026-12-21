import { expect, test, type Page } from '@playwright/test';

// A push delivered to the real notification worker, and the notification it shows.

// The default headless shell refuses every notification permission.
test.use({ channel: 'chromium' });

const title = 'Which hotel should I book for Lisbon?';
const itemId = 'it_' + Buffer.from('agent:research\0lisbon').toString('base64url');

test.beforeEach(async ({ request }) => {
  await request.post('/__fake/reset');
});

/** The installed worker, and a way to hand it a push as the browser would. */
async function installedWorker(page: Page) {
  await page.route('**/app/config.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, browserPush: true } } });
  });
  await page.context().grantPermissions(['notifications']);
  await page.route('**/v2/browser-push/subscription', route =>
    route.fulfill({ json: { supported: true, public_key: 'AA', subscription_id: null, session_guard: 'guard-a' } }));
  const devtools = await page.context().newCDPSession(page);
  let registrationId = '';
  devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    registrationId = registrations.find(r => !r.isDeleted && r.scopeURL.endsWith('/app/'))?.registrationId ?? registrationId;
  });
  await devtools.send('ServiceWorker.enable');
  await page.goto('/settings');
  await expect(page.getByRole('button', { name: 'Enable notifications' })).toBeVisible();
  await expect.poll(() => registrationId).not.toBe('');
  await expect.poll(() => page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistration('/app/'))?.active?.state)).toBe('activated');
  const shown = () => page.evaluate(async () => {
    const registration = (await navigator.serviceWorker.getRegistration('/app/'))!;
    return (await registration.getNotifications()).map(({ title, body, data }) => ({ title, body, intent: data?.intent }));
  });
  const push = (data: string) =>
    devtools.send('ServiceWorker.deliverPushMessage', { origin: new URL(page.url()).origin, registrationId, data });
  return { push, shown };
}

const general = { title: 'Harklight', body: 'You have a new message.' };

for (const [name, data, expected] of [
  ['title and text', JSON.stringify({ intent_id: 'fixture-intent', title: 'Research agent', body: title }),
    { title: 'Research agent', body: title, intent: 'fixture-intent' }],
  ['only an intent, as Servers send today', JSON.stringify({ intent_id: 'fixture-intent' }),
    { ...general, intent: 'fixture-intent' }],
  ['empty title and text', JSON.stringify({ intent_id: 'fixture-intent', title: '', body: '' }),
    { ...general, intent: 'fixture-intent' }],
  ['an unreadable payload', 'not json', { ...general, intent: undefined }],
] as const) {
  test(`a push with ${name} shows its notification`, async ({ page }) => {
    const { push, shown } = await installedWorker(page);
    await push(data);
    await expect.poll(shown, { timeout: 15_000 }).toEqual([expected]);
  });
}

test('clicking a delivered notification opens its message', async ({ page }) => {
  const { push, shown } = await installedWorker(page);
  await page.route('**/v2/browser-accounts', route =>
    route.fulfill({ json: { accounts: [{ person_id: 'fixture-person' }] } }));
  await page.route('**/v2/browser-push/intents/fixture-intent', route => {
    expect(route.request().headers()['harklight-account']).toBe('fixture-person');
    return route.fulfill({ json: { item_id: itemId } });
  });
  await push(JSON.stringify({ intent_id: 'fixture-intent', title: 'Research agent', body: title, person_id: 'fixture-person' }));
  await expect.poll(async () => (await shown()).length).toBe(1);
  // A script cannot press a system notification or open a window from a made-up
  // click, so the worker is handed the click and asked which address it opens.
  const worker = page.context().serviceWorkers().find(w => w.url().endsWith('/app/push-worker.js'))!;
  const address = await worker.evaluate(async () => {
    const scope = self as any;
    let opened = '';
    scope.clients.openWindow = async (url: string) => { opened = url; return null; };
    const [notification] = await scope.registration.getNotifications();
    scope.dispatchEvent(new scope.NotificationEvent('notificationclick', { notification }));
    return opened;
  });
  // It names the account the notification is for.
  expect(new URL(address).search).toBe('?account=fixture-person&notification=fixture-intent');
  await page.goto(address);
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
});
