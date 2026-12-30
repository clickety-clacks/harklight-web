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
  const [older, latest, more, last] = data.items.slice(0, 4);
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
      await route.fulfill({ json: pageToken ? { rev: data.rev, items: [more, last] } : { rev: data.rev, items: [latest], next_page: token } });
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
  const loadMore = results.getByRole('button', { name: 'Load more' });
  await loadMore.focus();
  await loadMore.press('Enter');
  await expect(results.getByText('Could not load more messages.')).toBeVisible();
  const retry = results.getByRole('button', { name: 'Try again' });
  await expect(retry).toBeFocused();
  await retry.press('Enter');
  await expect(results.getByTestId('row')).toHaveCount(3);
  await expect(results.getByTestId('row').filter({ hasText: more.message.title })).toBeFocused();
  await expect(results.getByTestId('row').filter({ hasText: last.message.title })).not.toBeFocused();
  expect(queries).toEqual([['a', null], [query, null], [query, token], [query, token]]);
  await search.press('Escape');
  await expect(button).toBeFocused();
});

test('opening a thread from an open search hit leaves one Back step out of search', async ({ page, request }) => {
  const standalone = 'Standalone search hit';
  const threaded = 'Threaded search hit';
  await request.post('/__fake/send', { data: { message: {
    sender_id: 'agent:notes', message_id: 'search-standalone', title: standalone, message_type: 'request',
  } } });
  await request.post('/__fake/send', { data: { message: {
    sender_id: 'agent:notes', message_id: 'search-threaded', title: threaded, message_type: 'request', thread: 'Search thread',
  } } });
  const inbox = await request.get('/v2/inbox', { headers: { 'Harklight-Api-Version': API_VERSION } });
  const { rev, items } = await inbox.json();
  await page.route('**/v2/search?**', route => route.fulfill({
    json: { rev, items: items.filter((item: { message: { title: string } }) => [standalone, threaded].includes(item.message.title)) },
  }));

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/inbox');
  const searchButton = page.getByRole('button', { name: 'Search messages' });
  await searchButton.click();
  const field = page.getByRole('searchbox', { name: 'Search messages' });
  await field.fill('search hit');
  const results = page.getByRole('complementary', { name: 'Message search' });
  await results.getByTestId('row').filter({ hasText: standalone }).click();
  await expect(page.getByRole('heading', { name: standalone })).toBeVisible();
  await results.getByTestId('row').filter({ hasText: threaded }).click();
  await expect(page.getByRole('heading', { name: threaded })).toBeVisible();

  await page.getByRole('complementary', { name: 'Thread' }).getByRole('button', { name: '‹ Search' }).click();
  await expect(field).toHaveValue('search hit');
  await page.getByRole('button', { name: 'Back from search' }).click();
  await expect(field).toBeHidden();
  await expect(searchButton).toBeFocused();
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
