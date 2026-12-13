// Real Agent -> Server -> targeted browser Show. Controlled duplicate delivery
// and item-read handoff cases live in tests/fake/show.spec.ts.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test, webOrigin } from './support/stack';

// Headless tab activation does not consistently emit the native window event.
async function foreground(page: Page) {
  await page.bringToFront();
  await page.evaluate(() => { window.focus(); window.dispatchEvent(new Event('focus')); });
}

const tags = { tag: ['@focus-priority', '@feed', '@chat'] };

test('Agent URL Shows open a new tab or offer a link when blocked', tags, async ({ page, context, world }) => {
  const agentHelp = execFileSync(process.env.HARKLIGHT_E2E_AGENT!, ['show', '--help'], { encoding: 'utf8' });
  test.skip(!agentHelp.includes('--url'), 'The selected Agent does not send URL Shows');
  const agent = await world.agent();
  const me = page.waitForResponse(r => new URL(r.url()).pathname === '/v2/me' && r.ok());
  await world.signIn(page);
  const version = (await me).headers()['harklight-api-version'];
  test.skip(!version || version < '2026-12-13', 'The selected Web and Server do not negotiate URL Shows');

  const clients = async () => (await agent.lines('focus')).at(-1).clients as { device_id: string; screen: string }[];
  const browserDevice = async () => (await clients()).find(c => c.device_id.startsWith('browser-'));
  await foreground(page);
  await expect.poll(async () => (await browserDevice())?.screen).toBe('inbox');
  const deviceId = (await browserDevice())!.device_id;
  await context.route('https://example.test/**', route => route.fulfill({ body: 'Pushed page' }));

  const url = 'https://example.test/opened';
  const popup = page.waitForEvent('popup');
  await agent.lines('show', '--url', url, '--device-id', deviceId);
  const opened = await popup;
  await expect(opened).toHaveURL(url);
  await opened.close();
  await foreground(page);

  await page.evaluate(() => { window.open = () => null; });
  const blocked = 'https://example.test/blocked';
  await agent.lines('show', '--url', blocked, '--device-id', deviceId);
  const link = page.getByRole('link', { name: 'Open link in a new tab' });
  await expect(link).toHaveAttribute('href', blocked);
  const clicked = page.waitForEvent('popup');
  await link.click();
  await expect(await clicked).toHaveURL(blocked);
});

test('Show opens only the targeted browser session foreground tab', tags, async ({ page, context, browser, world }) => {
  const agent = await world.agent();
  const message = await agent.send({ title: 'Open this synthetic message', reply: true });
  const chat = await agent.send({ title: 'Open this synthetic chat', reply: true });
  const clients = async () => (await agent.lines('focus')).at(-1).clients as { device_id: string; screen: string }[];
  await page.setViewportSize({ width: 390, height: 850 });
  await world.signIn(page);
  await expect.poll(async () => (await clients()).find(c => c.device_id.startsWith('browser-'))?.screen).toBe('inbox');
  const deviceId = (await clients()).find(c => c.device_id.startsWith('browser-'))!.device_id;
  const other = await context.newPage();
  await other.setViewportSize({ width: 390, height: 850 });
  await other.goto('/settings');
  const separate = await browser.newContext({ baseURL: webOrigin(), ignoreHTTPSErrors: true, viewport: { width: 390, height: 850 } });
  try {
    const isolated = await separate.newPage();
    await world.signIn(isolated);
    await isolated.getByRole('button', { name: 'Settings' }).click();
    await foreground(page);
    await expect.poll(async () => (await clients()).find(c => c.device_id === deviceId)?.screen).toBe('inbox');
    const before = await page.evaluate(() => history.length);
    const opId = randomUUID();
    await agent.lines('show', '--item-id', message.itemId, '--device-id', deviceId, '--op-id', opId);
    await expect(page.locator('.detail .msg-title')).toHaveText(message.title);
    await agent.lines('show', '--item-id', message.itemId, '--device-id', deviceId, '--op-id', opId);
    await expect.poll(async () => (await clients()).find(c => c.device_id === deviceId)?.screen).toBe('message');
    expect(await page.evaluate(() => history.length)).toBe(before + 1);
    await expect(other).toHaveURL(/\/settings$/);
    await expect(isolated).toHaveURL(/\/settings$/);
    await agent.lines('show', '--item-id', chat.itemId, '--device-id', deviceId, '--chat');
    await expect(page.locator('.detail .msg-title')).toHaveText(chat.title);
    const draft = page.getByRole('textbox', { name: 'Write a message' });
    await draft.fill('Keep the synthetic draft across Close and Back');
    await agent.lines('show', '--item-id', chat.itemId, '--device-id', deviceId, '--chat', '--op-id', randomUUID());
    await page.getByRole('button', { name: 'Close chat', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.detail .msg-title')).toHaveText(chat.title);
    await page.goBack();
    await expect(page.locator('.detail .msg-title')).toHaveText(message.title);
    await agent.lines('show', '--item-id', chat.itemId, '--device-id', deviceId, '--chat');
    await expect(draft).toHaveValue('Keep the synthetic draft across Close and Back');
    await agent.lines('show', '--item-id', chat.itemId, '--device-id', deviceId, '--chat', '--op-id', randomUUID());
    await page.goBack();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('.detail .msg-title')).toHaveText(chat.title);
    await agent.lines('show', '--item-id', chat.itemId, '--device-id', deviceId, '--chat');
    await expect(draft).toHaveValue('Keep the synthetic draft across Close and Back');
    await expect(other).toHaveURL(/\/settings$/);
    await expect(isolated).toHaveURL(/\/settings$/);
    await foreground(other);
    await expect.poll(async () => (await clients()).find(c => c.device_id === deviceId)?.screen).toBe('settings');
    await agent.lines('show', '--item-id', message.itemId, '--device-id', deviceId, '--chat');
    await expect(other.getByRole('textbox', { name: 'Write a message' })).toBeVisible();
    await other.getByRole('button', { name: 'Close chat', exact: true }).click();
    await expect(other.getByRole('dialog')).toHaveCount(0);
    await expect(other.locator('.detail .msg-title')).toHaveText(message.title);
    await other.goBack();
    await expect(other).toHaveURL(/\/settings$/);
    await expect(page.locator('.detail .msg-title')).toHaveText(chat.title);
    await expect(isolated).toHaveURL(/\/settings$/);
  } finally { await separate.close(); }
});

test('Show can open accessible older history outside the loaded inbox', tags, async ({ page, world }) => {
  const agent = await world.agent();
  const older = await agent.send({ title: 'Older accessible synthetic history', reply: true });
  await agent.lifecycle(older, 'answered');
  await agent.send({ title: 'Current synthetic message', reply: true });
  // Model an older page not yet fetched, while item reads stay on the real Server.
  await page.route(/\/v2\/inbox(?:\?|$)/, async route => {
    const response = await route.fetch(); const data = await response.json();
    data.items = data.items.filter((i: any) => i.item_id !== older.itemId);
    await route.fulfill({ response, json: data });
  });
  await page.setViewportSize({ width: 390, height: 850 });
  await world.signIn(page);
  const clients = async () => (await agent.lines('focus')).at(-1).clients as { device_id: string; screen: string }[];
  await expect.poll(async () => (await clients()).find(c => c.device_id.startsWith('browser-'))?.screen).toBe('inbox');
  const deviceId = (await clients()).find(c => c.device_id.startsWith('browser-'))!.device_id;
  const read = page.waitForResponse(r => new URL(r.url()).pathname === `/v2/items/${older.itemId}`);
  await agent.lines('show', '--item-id', older.itemId, '--device-id', deviceId);
  expect((await read).ok()).toBe(true);
  await expect(page.locator('.detail .msg-title')).toHaveText(older.title);
});
