import { devices, expect, test, type Page } from '@playwright/test';

const iPhone = devices['iPhone 15'];
const hint = 'To get notifications, tap Share, then Add to Home Screen.';

async function enableFeature(page: Page) {
  await page.route('**/app/config.json', async route => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, browserPush: true } } });
  });
}

/** A browser without web push, as iPhone Safari is outside a Home Screen web app. */
async function withoutPush(page: Page, { standalone = false } = {}) {
  await page.addInitScript(standalone => {
    delete (window as { PushManager?: unknown }).PushManager;
    Object.defineProperty(navigator, 'standalone', { value: standalone, configurable: true });
  }, standalone);
}

async function openNotifications(page: Page) {
  await page.goto('/inbox');
  await expect(page.getByTestId('row').first()).toBeVisible();
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('region', { name: 'Notifications' });
  await expect(settings.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible();
  return settings;
}

test.beforeEach(async ({ request }) => {
  await request.post('/__fake/reset');
});

test('the app links a web app manifest that opens the inbox standalone, with icons under /app/', async ({ page, request }) => {
  await page.goto('/inbox');
  const head = page.locator('head');
  await expect(head.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
  await expect(head.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Harklight');
  await expect(head.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute('content', 'default');
  const link = head.locator('link[rel="manifest"]');
  // A self-hosted Server serves /app/ only with the sign-in cookie.
  await expect(link).toHaveAttribute('crossorigin', 'use-credentials');
  const href = await link.getAttribute('href');
  expect(href).toMatch(/^\/app\/assets\/manifest-[0-9a-f]+\.webmanifest$/);
  const response = await request.get(href!);
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('application/manifest+json');
  const manifest = await response.json();
  expect(manifest).toMatchObject({
    name: 'Harklight', short_name: 'Harklight', start_url: '/inbox', scope: '/', display: 'standalone',
    background_color: '#341E37', theme_color: '#341E37',
  });
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(['192x192', '512x512']);
  const touchIcon = await head.locator('link[rel="apple-touch-icon"]').getAttribute('href');
  for (const src of [...manifest.icons.map((icon: { src: string }) => icon.src), touchIcon]) {
    expect(src).toMatch(/^\/app\/assets\//);
    const icon = await request.get(src);
    expect(icon.status()).toBe(200);
    expect(icon.headers()['content-type']).toBe('image/png');
  }
  // The start page and the notification worker are in the manifest's scope.
  expect((await request.get(manifest.start_url)).status()).toBe(200);
  expect((await request.get('/app/push-worker.js')).status()).toBe(200);
});

test.describe('iPhone Safari', () => {
  test.use({ userAgent: iPhone.userAgent, viewport: iPhone.viewport, deviceScaleFactor: iPhone.deviceScaleFactor, hasTouch: true });

  test('outside the Home Screen, Notifications says how to add the app', async ({ page }) => {
    await enableFeature(page);
    await withoutPush(page);
    const settings = await openNotifications(page);
    await expect(settings.getByRole('status')).toHaveText(hint);
    await expect(settings.getByText('Unavailable in this browser')).toHaveCount(0);
    await expect(settings.getByRole('button')).toHaveCount(0);
  });

  test('opened from the Home Screen without push, it keeps the current text', async ({ page }) => {
    await enableFeature(page);
    await withoutPush(page, { standalone: true });
    const settings = await openNotifications(page);
    await expect(settings.getByRole('status')).toHaveText('Unavailable in this browser');
  });
});

test('other browsers without push keep the current text', async ({ page }) => {
  await enableFeature(page);
  await withoutPush(page);
  const settings = await openNotifications(page);
  await expect(settings.getByRole('status')).toHaveText('Unavailable in this browser');
});
