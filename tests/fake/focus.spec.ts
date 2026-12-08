import { expect, test } from '@playwright/test';

for (const channel of ['BroadcastChannel', 'storage']) {
  test(`hands off focus across tabs via ${channel} and serializes their PUTs`, async ({ page, context }) => {
    await page.request.post('/__fake/reset');
    await context.addInitScript(({ fallback }) => {
      if (fallback) Object.defineProperty(window, 'BroadcastChannel', { value: undefined });
      else Object.defineProperty(window, 'localStorage', {
        get() { throw new DOMException('Storage unavailable', 'SecurityError'); },
      });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
    }, { fallback: channel === 'storage' });

    const foreground = (tab: typeof page, onVisibility = false) => tab.evaluate((visibility) => {
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      if (visibility) document.dispatchEvent(new Event('visibilitychange'));
      else window.dispatchEvent(new Event('focus'));
    }, onVisibility);
    const hide = async (tab: typeof page) => tab.evaluate(() => {
      Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false });
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const other = await context.newPage();
    await page.goto('/inbox');
    await other.goto('/settings');
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(other.getByTestId('connection-status')).toHaveText('Connected');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => { release = resolve; });
    const sent: string[] = [];
    await context.route('**/v2/devices/me/focus', async (route) => {
      const { screen } = route.request().postDataJSON();
      sent.push(screen);
      if (sent.length === 1) await hold;
      await route.continue();
    });
    try {
      await foreground(page);
      await expect.poll(() => sent.slice()).toEqual(['inbox']);
      await foreground(other);
      await hide(page);
      // Give the background handoff time to settle while the first PUT is held.
      await expect.poll(() => other.evaluate(() => navigator.locks.query().then((locks) => locks.pending?.length))).toBe(1);
      expect(sent).toEqual(['inbox']);
      release();
      await expect.poll(() => sent.slice()).toEqual(['inbox', 'settings']);
      await foreground(page, true);
      await hide(other);
      await expect.poll(() => sent.slice()).toEqual(['inbox', 'settings', 'inbox']);
    } finally {
      release();
    }
  });
}
