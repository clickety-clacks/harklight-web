import { expect, test } from '@playwright/test';
import { API_VERSION } from '../../src/v2/version';

test.beforeEach(async ({ request }) => {
  await request.post('/__fake/reset');
});

test.afterEach(async ({ request }) => {
  await request.post('/__fake/reset');
});

test('a new query wins over a slow one and retries its exact opaque continuation', async ({ page }) => {
  const inbox = await page.request.get('/v2/inbox', { headers: { 'Harklight-Api-Version': API_VERSION } });
  const data = await inbox.json();
  const [older, latest, more] = data.items.slice(0, 3);
  const token = 't'.repeat(240) + '+/=';
  const query = ' Mixed + value ';
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const completed = Promise.withResolvers<void>();
  const queries: [string | null, string | null][] = [];
  let triedPage = false;
  await page.route('**/v2/search?**', async route => {
    const params = new URL(route.request().url()).searchParams;
    const text = params.get('q');
    const pageToken = params.get('page');
    queries.push([text, pageToken]);
    if (text === 'a') {
      started.resolve();
      await release.promise;
      await route.fulfill({ json: { rev: data.rev, items: [older] } }).catch(() => {});
      completed.resolve();
    } else if (pageToken && !triedPage) {
      triedPage = true;
      await route.fulfill({ status: 503, json: { error: 'retry_later' } });
    } else {
      await route.fulfill({ json: pageToken ? { rev: data.rev, items: [more] } : { rev: data.rev, items: [latest], next_page: token } });
    }
  });

  await page.goto('/inbox');
  const button = page.getByRole('button', { name: 'Search messages' });
  await button.click();
  const search = page.getByRole('searchbox', { name: 'Search messages' });
  const results = page.getByRole('complementary', { name: 'Message search' });
  await expect(search).toBeFocused();
  await search.fill('a');
  await started.promise;
  await search.fill(query);
  await expect(results.getByTestId('row')).toContainText(latest.message.title);
  release.resolve();
  await completed.promise;
  await expect(results.getByTestId('row')).toHaveCount(1);
  await expect(results.getByTestId('row')).toContainText(latest.message.title);
  await results.getByRole('button', { name: 'Load more' }).click();
  await expect(results.getByText('Could not load more messages.')).toBeVisible();
  await results.getByRole('button', { name: 'Try again' }).click();
  await expect(results.getByTestId('row')).toHaveCount(2);
  expect(queries).toEqual([['a', null], [query, null], [query, token], [query, token]]);
  await search.press('Escape');
  await expect(button).toBeFocused();
});

test('switching accounts discards the earlier account’s in-flight search', async ({ page, request }) => {
  await request.post('/__fake/accounts');
  await page.goto('/account/sign-in');
  await page.getByRole('button', { name: 'Sign in as dana' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await page.getByRole('button', { name: 'Sign in as mara' }).click();
  await page.getByRole('dialog', { name: 'Name this account' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Approve the press kit?')).toBeVisible();

  const started = Promise.withResolvers<string | undefined>();
  const release = Promise.withResolvers<void>();
  const completed = Promise.withResolvers<void>();
  const accounts: (string | undefined)[] = [];
  await page.route('**/v2/search?**', async route => {
    const headers = route.request().headers();
    const query = new URL(route.request().url()).searchParams.get('q');
    const account = headers['harklight-account'];
    accounts.push(account);
    const response = await page.request.get('/v2/inbox', { headers });
    const { items, rev } = await response.json();
    if (query === 'studio') {
      started.resolve(account);
      await release.promise;
    }
    await route.fulfill({ json: { rev, items: items.slice(0, 1) } }).catch(() => {});
    if (query === 'studio') completed.resolve();
  });

  await page.getByRole('button', { name: 'Search messages' }).click();
  await page.getByRole('searchbox').fill('studio');
  expect(await started.promise).toBeTruthy();
  await page.getByRole('button', { name: 'Back from search' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByTestId('account').filter({ hasText: 'Northwind' }).getByRole('button', { name: /^Northwind/ }).click();
  await page.getByRole('button', { name: 'Search messages' }).click();
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await page.getByRole('searchbox').fill('northwind');
  const results = page.getByRole('complementary', { name: 'Message search' });
  await expect(results.getByTestId('row')).toHaveCount(1);
  const title = await results.locator('.row-title').innerText();
  release.resolve();
  await completed.promise;
  await expect(results.locator('.row-title')).toHaveText(title);
  expect(accounts).toHaveLength(2);
  expect(accounts[1]).toBeTruthy();
  expect(accounts[1]).not.toBe(accounts[0]);
});
