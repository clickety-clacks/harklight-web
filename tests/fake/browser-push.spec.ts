import { expect, test, type Page } from '@playwright/test';

const subscriptionPath = '/v2/browser-push/subscription';
const title = 'Which hotel should I book for Lisbon?';
const itemId = 'it_' + Buffer.from('agent:research\0lisbon').toString('base64url');
const itemPath = '/v2/items/' + itemId;
const fakeSubscription = {
  endpoint: 'https://push.invalid/subscription',
  expirationTime: null,
  keys: { p256dh: 'test-public-key', auth: 'test-auth' },
};

test.beforeEach(async ({ request }) => {
  await request.post('/__fake/reset');
});

async function enableFeature(page: Page) {
  await page.route('**/app/config.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, browserPush: true } } });
  });
}

type PushTestWindow = typeof window & { readPushAudit(): string[]; allowPushPermission(): void };

async function mockBrowserPush(page: Page, { held = false, subscribed = false } = {}) {
  await page.addInitScript(({ subscriptionJson, held, subscribed }) => {
    const audit: string[] = [];
    let allowPermission: (() => void) | undefined;
    const prompt = held ? new Promise<void>(resolve => { allowPermission = resolve; }) : Promise.resolve();
    let permission: NotificationPermission = subscribed ? 'granted' : 'default';
    let subscription: PushSubscription | null;
    const fake = {
      toJSON: () => subscriptionJson,
      unsubscribe: async () => {
        audit.push('unsubscribe');
        subscription = null;
        return true;
      },
    } as PushSubscription;
    subscription = subscribed ? fake : null;
    Object.defineProperty(Notification, 'permission', { get: () => permission });
    PushManager.prototype.getSubscription = async () => subscription;
    PushManager.prototype.subscribe = async ({ userVisibleOnly } = {}) => {
      audit.push(`subscribe:${userVisibleOnly}:${navigator.userActivation.isActive}`);
      await prompt;
      permission = 'granted';
      subscription = fake;
      return subscription;
    };
    Object.assign(window, { readPushAudit: () => audit, allowPushPermission: () => allowPermission?.() });
  }, { subscriptionJson: fakeSubscription, held, subscribed });
  return {
    audit: () => page.evaluate(() => (window as PushTestWindow).readPushAudit()),
    grantPermission: () => page.evaluate(() => (window as PushTestWindow).allowPushPermission()),
  };
}

function availability(session: string, bound: boolean) {
  return { supported: true, public_key: 'AA', subscription_id: bound ? 'fixture-binding' : null, session_guard: 'guard-' + session };
}

test('browser push stays off by default, including in preview', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/browser-push/')) requests.push(request.url());
  });
  await page.goto('/inbox?notification=example#preview');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Notifications' })).toHaveCount(0);
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations().then(registrations => registrations.length))).toBe(0);
  expect(requests).toEqual([]);
});

test('enable is explicit, disable removes the Server binding first, and sign-out uses the existing POST', async ({ page }) => {
  await enableFeature(page);
  const { audit } = await mockBrowserPush(page);
  const requests: string[] = [];
  let bound = false;
  let refuseDelete = true;
  await page.route(`**${subscriptionPath}`, async route => {
    const request = route.request();
    requests.push(request.method());
    if (request.method() === 'DELETE') {
      expect(await request.headerValue('Harklight-Push-Session')).toBe('guard-a');
      expect(await audit()).toEqual(['subscribe:true:true']);
      if (refuseDelete) return route.fulfill({ status: 503 });
      bound = false;
      return route.fulfill({ status: 204 });
    }
    if (request.method() === 'PUT') {
      expect(await request.headerValue('Harklight-Push-Session')).toBe('guard-a');
      expect(request.postDataJSON()).toEqual(fakeSubscription);
      bound = true;
    }
    return route.fulfill({ json: availability('a', bound) });
  });

  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  expect(requests).toEqual([]);
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('region', { name: 'Notifications' });
  const enable = settings.getByRole('button', { name: 'Enable notifications' });
  const disable = settings.getByRole('button', { name: 'Disable notifications' });
  await expect(enable).toBeVisible();
  await expect(settings.getByRole('status')).toHaveText('Off');
  expect(requests).toEqual(['GET']);
  expect(await audit()).toEqual([]);
  expect(await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    return registrations.map(({ scope, active }) => [new URL(scope).pathname, new URL(active!.scriptURL).pathname]);
  })).toEqual([['/app/', '/app/push-worker.js']]);
  expect(await page.evaluate(() => navigator.serviceWorker.controller)).toBeNull();

  await enable.click();
  await expect(settings.getByRole('status')).toHaveText('On');
  await disable.click();
  await expect(settings.getByText('Could not disable notifications. Try again.')).toBeVisible();
  expect(await audit()).toEqual(['subscribe:true:true']);

  refuseDelete = false;
  await disable.click();
  await expect(settings.getByRole('status')).toHaveText('Off');
  expect(await audit()).toEqual(['subscribe:true:true', 'unsubscribe']);

  await enable.click();
  await expect(settings.getByRole('status')).toHaveText('On');
  await page.getByRole('button', { name: 'Sign out' }).click();
  const logout = page.waitForRequest(request => new URL(request.url()).pathname === '/sign-out');
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  expect((await logout).method()).toBe('POST');
  await expect(page).toHaveURL(/\/account\/sign-out$/);
  expect(requests).toEqual(['GET', 'PUT', 'DELETE', 'DELETE', 'PUT']);
});

async function mockSessionBindings(page: Page, initiallyBound = false) {
  const requests: string[][] = [];
  const bindings = new Set(initiallyBound ? ['a'] : []);
  await page.route(`**${subscriptionPath}`, async route => {
    const request = route.request();
    const session = (await request.headerValue('cookie'))?.includes('fixture_session=b') ? 'b' : 'a';
    const guard = await request.headerValue('Harklight-Push-Session');
    requests.push([request.method(), session, guard ?? '']);
    if (request.method() !== 'GET' && guard !== 'guard-' + session) {
      return route.fulfill({ status: 409, json: { error: 'stale_request' } });
    }
    if (request.method() === 'PUT') {
      expect(request.postDataJSON()).toEqual(fakeSubscription);
      bindings.add(session);
    }
    if (request.method() === 'DELETE') {
      bindings.delete(session);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: availability(session, bindings.has(session)) });
  });
  const replaceSession = async (bound: boolean) => {
    bindings.delete('a');
    if (bound) bindings.add('b');
    await page.context().addCookies([{ name: 'fixture_session', value: 'b', url: page.url() }]);
  };
  return { bindings, requests, replaceSession };
}

test('permission granted after a session switch cannot enable notifications for the replacement session', async ({ page }) => {
  await enableFeature(page);
  const { audit, grantPermission } = await mockBrowserPush(page, { held: true });
  const { bindings, requests, replaceSession } = await mockSessionBindings(page);
  await page.goto('/settings');
  const settings = page.getByRole('region', { name: 'Notifications' });
  const enable = settings.getByRole('button', { name: 'Enable notifications' });
  await enable.click();
  await expect.poll(audit).toEqual(['subscribe:true:true']);
  expect(requests).toEqual([['GET', 'a', '']]);

  await replaceSession(false);
  await grantPermission();
  await expect(settings.getByText('Your sign-in changed. Choose again to update notifications.')).toBeVisible();
  await expect(enable).toBeEnabled();
  expect(bindings.has('b')).toBe(false);
  expect(requests).toEqual([['GET', 'a', ''], ['PUT', 'b', 'guard-a'], ['GET', 'b', '']]);

  await enable.click();
  await expect(settings.getByRole('status')).toHaveText('On');
  expect(requests.at(-1)).toEqual(['PUT', 'b', 'guard-b']);
  expect(bindings.has('b')).toBe(true);
  expect(await audit()).toEqual(['subscribe:true:true']);
});

test('stale disable leaves the replacement session binding and browser subscription active', async ({ page }) => {
  await enableFeature(page);
  const { audit } = await mockBrowserPush(page, { subscribed: true });
  const { bindings, requests, replaceSession } = await mockSessionBindings(page, true);
  await page.goto('/settings');
  const settings = page.getByRole('region', { name: 'Notifications' });
  const disable = settings.getByRole('button', { name: 'Disable notifications' });
  await expect(settings.getByText('On', { exact: true })).toBeVisible();
  await replaceSession(true);
  await disable.click();
  await expect(settings.getByText('Your sign-in changed. Choose again to update notifications.')).toBeVisible();
  await expect(disable).toBeEnabled();
  expect(bindings.has('b')).toBe(true);
  expect(await audit()).toEqual([]);
  expect(requests).toEqual([['GET', 'a', ''], ['DELETE', 'b', 'guard-a'], ['GET', 'b', '']]);

  await disable.click();
  await expect(settings.getByRole('status')).toHaveText('Off');
  expect(requests.at(-1)).toEqual(['DELETE', 'b', 'guard-b']);
  expect(bindings.has('b')).toBe(false);
  expect(await audit()).toEqual(['unsubscribe']);
});

test('a Server without a session guard cannot offer subscription controls', async ({ page }) => {
  await enableFeature(page);
  const { audit } = await mockBrowserPush(page);
  await page.route(`**${subscriptionPath}`, route =>
    route.fulfill({ json: { supported: true, public_key: 'AA', subscription_id: 'legacy-binding' } }));
  await page.goto('/settings');
  const settings = page.getByRole('region', { name: 'Notifications' });
  await expect(settings.getByText('Unavailable on this server')).toBeVisible();
  await expect(settings.getByRole('button')).toHaveCount(0);
  expect(await audit()).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});

test('blocked browser permission gives a status without offering Enable', async ({ page }) => {
  await enableFeature(page);
  await page.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }));
  await page.route(`**${subscriptionPath}`, route =>
    route.fulfill({ json: availability('a', false) }));
  await page.goto('/settings');
  const settings = page.getByRole('region', { name: 'Notifications' });
  await expect(settings.getByRole('status')).toHaveText('Blocked in browser settings');
  await expect(settings.getByRole('button', { name: 'Enable notifications' })).toHaveCount(0);
});

test('a cold notification opens the question after the intent and ordinary item reads', async ({ page }) => {
  await enableFeature(page);
  const reads: string[] = [];
  await page.route('**/v2/browser-push/intents/fixture-intent', route => {
    reads.push('intent');
    return route.fulfill({ json: { item_id: itemId } });
  });
  await page.route(`**${itemPath}`, route => {
    reads.push('item');
    return route.continue();
  });
  await page.goto('/inbox?notification=fixture-intent');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page).toHaveURL(/\/inbox$/);
  expect(reads).toEqual(['intent', 'item']);
});

test('a question that closes before the item read does not open from a notification', async ({ page }) => {
  await enableFeature(page);
  await page.route('**/v2/browser-push/intents/closing', route => route.fulfill({ json: { item_id: itemId } }));
  await page.route(`**${itemPath}`, async route => {
    const response = await route.fetch();
    const { item } = await response.json();
    return route.fulfill({ response, json: { item: { ...item, terminal: { state: 'expired', at_ms: 1000 } } } });
  });
  await page.goto('/inbox?notification=closing');
  await expect(page.getByText('This question is unavailable in this account.')).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
});

test('a shared question that stops accepting this person’s answer does not open from a notification', async ({ page }) => {
  await enableFeature(page);
  await page.route('**/v2/browser-push/intents/shared-question', route => route.fulfill({ json: { item_id: itemId } }));
  await page.route(`**${itemPath}`, async route => {
    const response = await route.fetch();
    const { item } = await response.json();
    return route.fulfill({ response, json: {
      item: { ...item, terminal: null, shared: { shared_id: 'shared-question', can_answer: false, members: [], answers: [] } },
    } });
  });
  await page.goto('/inbox?notification=shared-question');
  await expect(page.getByText('This question is unavailable in this account.')).toBeVisible();
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
});

test('an unavailable intent preserves the current account without reading the target item', async ({ page }) => {
  await enableFeature(page);
  let itemReads = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname === itemPath) itemReads++;
  });
  await page.route('**/v2/browser-push/intents/other-account', route => route.fulfill({ status: 404, json: {} }));
  await page.goto('/inbox?notification=other-account');
  await expect(page.getByText('This question is unavailable in this account.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toHaveAttribute('href', '/account/');
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await expect(page.getByText('Dana Reyes')).toBeVisible();
  expect(itemReads).toBe(0);
});

test('a signed-out notification offers explicit sign-in without passing the intent to auth', async ({ page, request }) => {
  await enableFeature(page);
  await request.post('/__fake/end-session');
  await page.goto('/inbox?notification=fixture-intent');
  await expect(page.getByText('Sign in to open this question.')).toBeVisible();
  await expect(page).toHaveURL(/\/inbox$/);
  await page.getByRole('link', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/devices$/);
});

test('opening the app asks an installed worker to update', async ({ page }) => {
  await enableFeature(page);
  await page.addInitScript(() => {
    const update = ServiceWorkerRegistration.prototype.update;
    ServiceWorkerRegistration.prototype.update = function () {
      sessionStorage.setItem('worker-updates', String(Number(sessionStorage.getItem('worker-updates')) + 1));
      return update.call(this);
    };
  });
  const updates = () => page.evaluate(() => Number(sessionStorage.getItem('worker-updates')));
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  // A browser without the worker is left alone.
  expect(await updates()).toBe(0);
  await page.evaluate(async () => { await navigator.serviceWorker.register('/app/push-worker.js', { scope: '/app/' }); });
  await page.reload();
  await expect.poll(updates).toBe(1);
});
