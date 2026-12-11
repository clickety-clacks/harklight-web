import { expect, test, type Page } from '@playwright/test';

const fake = (page: Page, action: string, data: unknown = {}) => page.request.post(`/__fake/${action}`, { data });
const titles = ['Digest first', 'Digest second', 'Digest third'];
const seenAction = { schema: 'attention-client.actions/1', actions: [{ id: 'seen', label: 'Seen', kind: 'value', value: 'seen' }] };
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Mark all FYIs seen?' });
const bulkButton = (page: Page) => page.getByRole('navigation', { name: 'FYI list controls' }).getByRole('button', { name: /^Mark all seen$/i });
const inbox = async (page: Page) => (await page.request.get('/v2/inbox')).json();

async function setup(page: Page, split: boolean, width: number, shared = false) {
  await fake(page, 'reset');
  if (split) {
    await fake(page, 'progress-seen-flag', { on: true });
    await fake(page, 'progress-seen', { version: true, viewed: true });
    await fake(page, 'client-version', { version: '2026-12-12' });
  }
  for (const title of ['Quarterly report is ready', 'The hosting card expires next month', 'Your week ahead']) {
    await fake(page, 'retract', { title });
  }
  for (const [i, title] of titles.entries()) {
    await fake(page, 'send', { message: { sender_id: 'agent:news', message_id: `digest-${i}`, title, message_type: 'fyi', answer_ui: seenAction } });
  }
  if (shared) await fake(page, 'shared-messages', { on: true });
  await page.setViewportSize({ width, height: 900 });
  await page.emulateMedia({ colorScheme: width === 390 ? 'light' : 'dark' });
  await page.goto('/inbox#preview');
  await page.getByRole('button', { name: 'Open FYIs, 3 unseen' }).click();
}

for (const split of [false, true]) {
  for (const width of [390, 1280]) {
    test(`${split ? 'split' : 'legacy'} Digest confirms bulk Seen, cancel and Escape preserve items at ${width}px`, async ({ page }) => {
      await setup(page, split, width);
      const writes: { path: string; body: { items?: { item_id: string }[] } }[] = [];
      page.on('request', (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() === 'POST' && /^\/v2\/items\//.test(path)) writes.push({ path, body: request.postDataJSON() });
      });
      const before = await inbox(page);
      const originalRows = await page.locator('.fyi-open').allTextContents();

      await bulkButton(page).focus();
      await bulkButton(page).press('Enter');
      await expect(dialog(page)).toBeVisible();
      await expect(dialog(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
      await page.screenshot({ path: `test-results/screens/fyi-confirm-${split ? 'split' : 'legacy'}-${width}.png` });
      await dialog(page).getByRole('button', { name: 'Cancel' }).click();
      await expect(dialog(page)).toHaveCount(0);
      await expect(bulkButton(page)).toBeFocused();
      await bulkButton(page).press('Enter');
      await page.keyboard.press('Escape');
      await expect(dialog(page)).toHaveCount(0);
      await expect(bulkButton(page)).toBeFocused();
      await expect(page.locator('.fyi-unseen')).toHaveText('3 unseen');
      expect(await page.locator('.fyi-open').allTextContents()).toEqual(originalRows);
      expect((await inbox(page)).items).toEqual(before.items);
      expect(writes).toEqual([]);

      // Individual Seen remains immediate and needs no bulk confirmation.
      await page.getByRole('button', { name: 'Mark seen: Digest first', exact: true }).click();
      await expect(page.locator('.fyi-unseen')).toHaveText('2 unseen');
      await expect(dialog(page)).toHaveCount(0);
      expect(writes).toHaveLength(1);
      const beforeBulk = await inbox(page);
      const targets = beforeBulk.items.filter((item: { message: { title: string } }) => titles.slice(1).includes(item.message.title));

      await bulkButton(page).click();
      await dialog(page).getByRole('button', { name: 'Mark all seen', exact: true }).press('Enter');
      await expect(dialog(page)).toHaveCount(0);
      await expect(page.locator('.fyi-unseen')).toHaveText('0 unseen');
      await expect(bulkButton(page)).toBeDisabled();
      await expect(page.getByRole('heading', { name: 'FYIs', exact: true })).toBeFocused();
      if (split) {
        expect(writes.slice(1).map((w) => w.path)).toEqual(['/v2/items/seen']);
        expect(writes[1].body.items!.map((item) => item.item_id).sort()).toEqual(targets.map((item: { item_id: string }) => item.item_id).sort());
        await expect(page.locator('.fyi-open')).toHaveCount(3);
        await expect(page.getByRole('button', { name: /^Acknowledge:/ })).toHaveCount(3);
      } else {
        expect(writes.slice(1).map((w) => w.path).sort()).toEqual(targets.map((item: { item_id: string }) => `/v2/items/${item.item_id}/answer`).sort());
        await expect(page.locator('.fyi-open')).toHaveCount(0);
      }
      const after = await inbox(page);
      const otherItems = (items: typeof after.items) => items
        .filter((item: { message: { title: string } }) => !titles.includes(item.message.title))
        .map(({ item_id, message, request_revision, seen, acknowledged, terminal }: typeof after.items[number]) =>
          ({ item_id, message, request_revision, seen, acknowledged, terminal }));
      expect(otherItems(after.items)).toEqual(otherItems(before.items));
      for (const title of titles) {
        const item = after.items.find((item: { message: { title: string } }) => item.message.title === title);
        if (split) {
          expect(item.seen).toBe(true);
          expect(item.acknowledged).toBe(false);
        } else expect(item.terminal?.answer?.kind).toBe('seen');
      }
      await page.getByRole('button', { name: 'Back to Inbox' }).click();
      if (split) await expect(page.getByRole('button', { name: 'Open FYIs, 0 unseen' })).toBeVisible();
      else await expect(page.getByRole('button', { name: /^Open FYIs/ })).toHaveCount(0);
    });
  }
}

test('a confirmed Digest Seen failure leaves the existing retry path available', async ({ page }) => {
  await setup(page, true, 390);
  await page.route('**/v2/items/seen', (route) => route.fulfill({ status: 400, json: { error: 'invalid_field', retryable: false } }));
  await bulkButton(page).click();
  await dialog(page).getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(bulkButton(page)).toBeEnabled();
  await expect(page.locator('.fyi-unseen')).toHaveText('3 unseen');
  await page.unroute('**/v2/items/seen');
  await bulkButton(page).click();
  await dialog(page).getByRole('button', { name: 'Mark all seen', exact: true }).click();
  await expect(page.locator('.fyi-unseen')).toHaveText('0 unseen');
});

test('the separately labelled Digest Acknowledge all remains direct', async ({ page }) => {
  await setup(page, true, 1280);
  // Older Servers keep the existing bulk acknowledgement, with its explicit name.
  await fake(page, 'progress-seen', { version: false, viewed: false });
  await fake(page, 'client-version', { version: '2026-12-09' });
  await page.reload();
  await page.getByRole('button', { name: /^Open FYIs/ }).click();
  await page.getByRole('button', { name: 'Acknowledge all', exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('.fyi-open')).toHaveCount(0);
});

for (const width of [390, 1280]) {
  test(`Digest discards Seen confirmation when the Server removes Seen at ${width}px`, async ({ page }) => {
    await setup(page, true, width, true);
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.startsWith('/v2/items/')) writes.push(request.url());
    });
    await bulkButton(page).click();
    await expect(dialog(page)).toBeVisible();
    // A normal reconnect refreshes the Server capabilities while the dialog is open.
    await fake(page, 'progress-seen', { version: true, viewed: false });
    await fake(page, 'expire-cursor');
    const acknowledge = page.getByRole('button', { name: 'Acknowledge all', exact: true });
    await expect(acknowledge).toBeVisible({ timeout: 15000 });
    await expect(dialog(page)).toHaveCount(0);
    await expect(acknowledge).toBeFocused();
    await expect(page.locator('.fyi-open')).toHaveCount(3);
    expect(writes).toEqual([]);
    const items = (await inbox(page)).items.filter((item: { message: { title: string } }) => titles.includes(item.message.title));
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.acknowledged).toBe(false);
      expect(item.terminal).toBeNull();
    }
    // Restoring the capability cannot revive the discarded confirmation.
    await fake(page, 'progress-seen', { version: true, viewed: true });
    await fake(page, 'expire-cursor');
    await expect(bulkButton(page)).toBeVisible({ timeout: 15000 });
    await expect(dialog(page)).toHaveCount(0);
    await expect(page.locator('.fyi-unseen')).toHaveText('3 unseen');
    expect(writes).toEqual([]);
    await bulkButton(page).click();
    await dialog(page).getByRole('button', { name: 'Mark all seen', exact: true }).click();
    await expect(page.locator('.fyi-unseen')).toHaveText('0 unseen');
    await expect(page.getByRole('button', { name: /^Acknowledge:/ })).toHaveCount(3);
  });
}
