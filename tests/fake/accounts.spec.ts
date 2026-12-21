import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';

// Several Hosted accounts signed in at once, against
// the fake Server's two people. Dana holds the usual sample messages; Mara
// holds three requests of her own.

const DANA = 'Which hotel should I book for Lisbon?';
const MARA = 'Approve the press kit?';

async function act(page: Page, what: string, data: object = {}) {
  const response = await page.request.post(`/__fake/${what}`, { data });
  expect(response.ok()).toBe(true);
  return response.json();
}

test.beforeEach(async ({ page }) => {
  await act(page, 'reset');
  await act(page, 'accounts');
});
test.afterEach(async ({ page }) => {
  await act(page, 'reset');
});

const row = (page: Page, title: string) => page.getByTestId('row').filter({ hasText: title }).first();
const account = (page: Page, name: string) => page.getByTestId('account').filter({ hasText: name });
const compose = (page: Page) => page.locator('.compose-field');
const openSettings = (page: Page) => page.getByRole('button', { name: 'Settings' }).click();

async function signInWithoutAccount(page: Page) {
  const response = await page.request.post('/account/sign-in', { form: { person: 'dana' }, maxRedirects: 0 });
  expect(response.status()).toBe(303);
  await page.goto('/inbox');
  await expect(row(page, DANA)).toBeVisible();
}

async function signInFirst(page: Page) {
  await page.goto('/account/sign-in');
  await page.getByRole('button', { name: 'Sign in as dana' }).click();
  await expect(row(page, DANA)).toBeVisible();
}

/** Add Mara from Settings, keeping the name offered. */
async function addSecond(page: Page) {
  await openSettings(page);
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await page.getByRole('button', { name: 'Sign in as mara' }).click();
  await page.getByRole('dialog', { name: 'Name this account' }).getByRole('button', { name: 'Save' }).click();
  await expect(row(page, MARA)).toBeVisible();
}

async function switchTo(page: Page, name: string) {
  if (!page.url().includes('/settings')) await openSettings(page);
  await account(page, name).getByRole('button', { name: new RegExp(`^${name}`) }).click();
}

test('adding an account keeps the first signed in, names it, and shows what waits in the other', async ({ page }) => {
  await signInFirst(page);
  await expect(page).toHaveTitle('Harklight');
  await openSettings(page);
  // One account: no second row, no count, the usual sign-out.
  await expect(page.getByTestId('account')).toHaveCount(1);
  await expect(account(page, 'Northwind')).toContainText('Current');
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await expect(page).toHaveURL(/\/account\/sign-in\?add=1$/);
  await page.getByRole('button', { name: 'Sign in as mara' }).click();

  // The name offered for a personal mailbox is the mailbox's, as in the app.
  const naming = page.getByRole('dialog', { name: 'Name this account' });
  await expect(naming.getByLabel('Account name')).toHaveValue('mara');
  await naming.getByLabel('Account name').fill('Studio');
  await naming.getByRole('button', { name: 'Save' }).click();
  await expect(row(page, MARA)).toBeVisible();
  await expect(row(page, DANA)).toHaveCount(0);
  await expect(page).toHaveTitle('Studio · Harklight');

  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
  await expect(row(page, MARA)).toHaveCount(0);
  await expect(page).toHaveTitle('Northwind · Harklight');

  await openSettings(page);
  await expect(account(page, 'Studio')).toContainText('Connected');
  await expect(account(page, 'Studio')).toContainText('3 waiting');
  await expect(account(page, 'Northwind')).not.toContainText('waiting');
  // Answered elsewhere, one fewer waits when the person comes back to Settings.
  await act(page, 'answer-elsewhere', { account: 'mara', title: MARA });
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await openSettings(page);
  await expect(account(page, 'Studio')).toContainText('2 waiting');
  await act(page, 'answer-elsewhere', { account: 'mara', title: 'Which photo leads?' });
  await act(page, 'answer-elsewhere', { account: 'mara', title: 'Pay the invoice?' });
  await page.reload();
  await expect(account(page, 'Studio')).toContainText('Connected');
  await expect(account(page, 'Studio')).not.toContainText('waiting');

  const studio = account(page, 'Studio');
  await studio.getByRole('button', { name: 'Actions for Studio' }).click();
  await expect(studio.locator('.account-actions').locator('button, a')).toHaveText(['Rename', 'Sign out']);
  await page.getByRole('button', { name: 'Rename' }).click();
  const rename = page.getByRole('dialog', { name: 'Rename account' });
  await rename.getByLabel('Account name').fill('Press');
  await rename.getByRole('button', { name: 'Save' }).click();
  await expect(account(page, 'Press')).toBeVisible();
});

test('every request names the open account, and so do the links to its pages', async ({ page }) => {
  await signInFirst(page);
  await addSecond(page);
  await openSettings(page);
  await expect(page.getByRole('link', { name: 'Account', exact: true })).toHaveAttribute('href', '/account/?account=mara');
  await expect(page.getByRole('link', { name: 'Plan and billing' })).toHaveAttribute('href', '/account/billing?account=mara');
  await expect(page.getByRole('link', { name: 'Connections' })).toHaveAttribute('href', '/connections?account=mara');
  await expect(page.getByRole('link', { name: 'Connect an agent' })).toHaveAttribute('href', '/components?account=mara');
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
  const { requests } = await (await page.request.get('/__fake/accounts-state')).json();
  const unnamed = requests.filter((r: { account: string | null; path: string }) =>
    !r.account && !['/v2/browser-accounts', '/account/sign-in'].includes(r.path));
  expect(unnamed).toEqual([]);
  expect(requests.some((r: { path: string; account: string }) => r.path === '/v2/changes' && r.account === 'mara')).toBe(true);
});

async function answer(page: Page, title: string, choice: string) {
  await row(page, title).click();
  await page.getByRole('radio', { name: choice, exact: true }).click();
  const body = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/answer'));
  await page.getByRole('button', { name: 'Send answer' }).click();
  return (await body).headers()['harklight-account'];
}

test('two tabs show two accounts; each answer reaches its own, and reload and Back keep the account', async ({ page, context }) => {
  await signInFirst(page);
  await addSecond(page);
  const other = await context.newPage();
  await other.goto('/inbox?account=dana');
  await expect(row(other, DANA)).toBeVisible();
  // An address without an account opens the last one used here.
  const third = await context.newPage();
  await third.goto('/inbox');
  await expect(row(third, DANA)).toBeVisible();
  await third.close();

  await act(page, 'send', { account: 'dana', message: {
    sender_id: 'agent:ops', message_id: 'deploy', title: 'Deploy now?', message_type: 'request',
    answer_ui: { schema: 'attention-client.actions/1', actions: [{ id: 'go', label: 'Go', kind: 'value', value: 'go' }] },
  } });
  expect(await answer(page, MARA, 'Yes')).toBe('mara');
  expect(await answer(other, 'Deploy now?', 'Go')).toBe('dana');
  await expect(row(other, MARA)).toHaveCount(0);

  await page.reload();
  await expect(row(page, 'Pay the invoice?')).toBeVisible();
  await expect(row(page, DANA)).toHaveCount(0);

  // Back over a switch returns to the account that page was.
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
  await page.goBack();
  await expect(account(page, 'mara')).toContainText('Current');
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(row(page, 'Pay the invoice?')).toBeVisible();
});

test('unsent text and a send under way stay with their account across a switch', async ({ page }) => {
  await signInFirst(page);
  await addSecond(page);
  await row(page, MARA).click();
  await compose(page).fill('Half a thought');
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();

  // A reply whose connection is slow finishes as Dana after the switch.
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/replies', async (route) => { await held; await route.continue(); });
  await row(page, DANA).click();
  await compose(page).fill('Sent by Dana');
  const sent = page.waitForRequest('**/replies');
  await page.getByRole('button', { name: 'Send message' }).click();
  expect((await sent).headers()['harklight-account']).toBe('dana');
  await switchTo(page, 'mara');
  await expect(row(page, MARA)).toBeVisible();
  await row(page, MARA).click();
  await expect(compose(page)).toHaveValue('Half a thought');
  await expect(page.getByText('Sent by Dana')).toHaveCount(0);
  const done = page.waitForResponse('**/replies');
  release();
  expect((await done).ok()).toBe(true);
  await switchTo(page, 'Northwind');
  await row(page, DANA).click();
  await expect(page.getByText('Sent by Dana')).toHaveCount(1);
});

test('adding another account preserves the first account’s unsent chat draft', async ({ page }) => {
  await signInFirst(page);
  await row(page, DANA).click();
  await compose(page).fill('Still working on this');
  await page.locator('input[type=file]').setInputFiles({
    name: 'hotel-notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Hotel notes'),
  });
  await addSecond(page);
  await row(page, MARA).click();
  await expect(compose(page)).toHaveValue('');
  await expect(page.getByText('hotel-notes.txt')).toHaveCount(0);
  await switchTo(page, 'Northwind');
  await row(page, DANA).click();
  await expect(compose(page)).toHaveValue('Still working on this');
  await expect(page.getByText('hotel-notes.txt')).toBeVisible();
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.locator('.turn--me[data-turn]').filter({ hasText: 'Still working on this' })).toContainText('hotel-notes.txt');
});

test('Add works again after Back restores Settings from the back-forward cache', async ({ baseURL }) => {
  const browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
  try {
    const page = await browser.newPage({ baseURL });
    await page.addInitScript(() => {
      window.addEventListener('pageshow', (event) => {
        document.documentElement.dataset.restored = String(event.persisted);
      });
    });
    await signInFirst(page);
    await openSettings(page);
    const add = page.getByRole('link', { name: 'Sign in to another account' });
    await add.click();
    await expect(page).toHaveURL(/\/account\/sign-in\?add=1$/);
    await page.evaluate(() => history.back());
    await expect(page.locator('html')).toHaveAttribute('data-restored', 'true');
    await add.click();
    await expect(page).toHaveURL(/\/account\/sign-in\?add=1$/);
  } finally {
    await browser.close();
  }
});

const savedDraftAccounts = (page: Page) => page.evaluate(() => new Promise<IDBValidKey[]>((resolve, reject) => {
  const open = indexedDB.open('harklight.add-account-drafts');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction('accounts', 'readonly');
    const keys = tx.objectStore('accounts').getAllKeys();
    tx.oncomplete = () => { db.close(); resolve(keys.result); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  };
}));

async function startAddWithDraft(page: Page) {
  await row(page, DANA).click();
  await compose(page).fill('Draft in a tab about to close');
  await page.locator('input[type=file]').setInputFiles({
    name: 'abandoned.txt', mimeType: 'text/plain', buffer: Buffer.from('Picked file'),
  });
  await openSettings(page);
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await expect(page).toHaveURL(/\/account\/sign-in\?add=1$/);
  expect(await savedDraftAccounts(page)).toEqual(['dana']);
}

test('opening the same account in a second tab leaves the Add draft for its originating tab', async ({ page, context }) => {
  await signInFirst(page);
  await startAddWithDraft(page);
  const other = await context.newPage();
  await other.goto('/inbox?account=dana');
  await row(other, DANA).click();
  await expect(compose(other)).toHaveValue('');
  await expect(other.getByText('abandoned.txt')).toHaveCount(0);
  expect(await savedDraftAccounts(other)).toEqual(['dana']);

  await page.getByRole('button', { name: 'Sign in as mara' }).click();
  await page.getByRole('dialog', { name: 'Name this account' }).getByRole('button', { name: 'Save' }).click();
  await switchTo(page, 'Northwind');
  await row(page, DANA).click();
  await expect(compose(page)).toHaveValue('Draft in a tab about to close');
  await expect(page.getByText('abandoned.txt')).toBeVisible();
  expect(await savedDraftAccounts(page)).toEqual([]);
});

test('signing out of a connected account clears its abandoned draft', async ({ page, context }) => {
  await signInFirst(page);
  await addSecond(page);
  const other = await context.newPage();
  await other.goto('/inbox?account=dana');
  await startAddWithDraft(other);
  await other.close();
  await openSettings(page);
  expect(await savedDraftAccounts(page)).toEqual(['dana']);
  const northwind = account(page, 'Northwind');
  await northwind.getByRole('button', { name: 'Actions for Northwind' }).click();
  await northwind.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(row(page, MARA)).toBeVisible();
  expect(await savedDraftAccounts(page)).toEqual([]);
});

test('adding with an empty draft clears the same account’s abandoned snapshot', async ({ page, context }) => {
  await signInFirst(page);
  const other = await context.newPage();
  await other.goto('/inbox?account=dana');
  await startAddWithDraft(other);
  await other.close();

  expect(await savedDraftAccounts(page)).toEqual(['dana']);
  await addSecond(page);
  expect(await savedDraftAccounts(page)).toEqual([]);
});

test('each account shows its own separate rows for messages in the same sender thread', async ({ page, context }) => {
  await signInFirst(page);
  await addSecond(page);
  const dana = await context.newPage();
  await dana.goto('/inbox?account=dana');
  await expect(row(dana, DANA)).toBeVisible();

  const titles = { dana: ['Dana step one', 'Dana step two'], mara: ['Mara step one', 'Mara step two'] };
  for (const person of ['dana', 'mara'] as const) {
    for (const [i, title] of titles[person].entries()) {
      await act(page, 'send', { account: person, message: {
        sender_id: 'agent:ops', message_id: `step-${i}`, thread: 'rollout', title, message_type: 'request',
      } });
    }
  }
  for (const [tab, own, other] of [[dana, titles.dana, titles.mara], [page, titles.mara, titles.dana]] as const) {
    for (const title of own) await expect(tab.getByTestId('row').filter({ hasText: title })).toHaveCount(1);
    for (const title of other) await expect(tab.getByTestId('row').filter({ hasText: title })).toHaveCount(0);
    await expect(tab.getByText(/\d+ messages from /)).toHaveCount(0);
  }
});

test('what arrives while another account is open is there on switching back', async ({ page }) => {
  await signInFirst(page);
  await addSecond(page);
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
  await act(page, 'send', { account: 'mara', message: { sender_id: 'agent:studio', message_id: 'late', title: 'Late arrival' } });
  await switchTo(page, 'mara');
  await expect(row(page, 'Late arrival')).toBeVisible();
});

test('signing out of one account leaves the other, from its menu and from the open one', async ({ page }) => {
  await signInFirst(page);
  await addSecond(page);
  await switchTo(page, 'Northwind');
  await openSettings(page);
  // Not the open one: the open one stays.
  await account(page, 'mara').getByRole('button', { name: 'Actions for mara' }).click();
  await account(page, 'mara').getByRole('button', { name: 'Sign out' }).click();
  const dialog = page.getByRole('dialog', { name: 'Sign out of mara?' });
  await expect(dialog).toContainText('You will stop getting messages for mara in this browser. Northwind and your iPhone stay signed in.');
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(row(page, DANA)).toBeVisible();
  await expect(page).toHaveTitle('Harklight');

  await addSecond(page);
  await openSettings(page);
  await page.getByRole('button', { name: 'Sign out of mara' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  // The open one: another signed-in account opens.
  await expect(row(page, DANA)).toBeVisible();

  await openSettings(page);
  await expect(page.getByTestId('account')).toHaveCount(1);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await page.getByRole('dialog', { name: 'Sign out of Harklight?' }).getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByText('You are signed out')).toBeVisible();
});

test('a tab whose account is signed out goes to sign in, never to another account', async ({ page, context }) => {
  await signInFirst(page);
  await addSecond(page);
  const other = await context.newPage();
  await other.goto('/inbox?account=dana');
  await expect(row(other, DANA)).toBeVisible();
  await openSettings(page);
  await page.getByRole('button', { name: 'Sign out of mara' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(row(page, DANA)).toBeVisible();
  await page.goto('/inbox?account=mara');
  await expect(page).toHaveURL(/\/account\/sign-in\?add=1&account=mara$/);
  await expect(row(other, DANA)).toBeVisible();
});

// ---------- notifications ----------

/** A browser that allows notifications, with one address; it outlives a page. */
async function allowPush(context: BrowserContext) {
  await context.addInitScript(() => {
    const KEY = 'test-push';
    const fake = {
      toJSON: () => ({ endpoint: 'https://push.invalid/browser', expirationTime: null, keys: { p256dh: 'test', auth: 'test' } }),
      unsubscribe: async () => { localStorage.removeItem(KEY); return true; },
    } as unknown as PushSubscription;
    Object.defineProperty(Notification, 'permission', { get: () => (localStorage.getItem(KEY) ? 'granted' : 'default') });
    PushManager.prototype.getSubscription = async () => (localStorage.getItem(KEY) ? fake : null);
    PushManager.prototype.subscribe = async () => { localStorage.setItem(KEY, '1'); return fake; };
  });
}
const registered = async (page: Page) => (await (await page.request.get('/__fake/accounts-state')).json()).pushes;
const subscribed = (page: Page) => page.evaluate(() => localStorage.getItem('test-push') === '1');

test('one notification switch covers every account, through adding and signing out', async ({ page, context }) => {
  await act(page, 'accounts', { push: true });
  await allowPush(context);
  await signInFirst(page);
  await openSettings(page);
  const settings = page.getByRole('region', { name: 'Notifications' });
  await settings.getByRole('button', { name: 'Enable notifications' }).click();
  await expect(settings.getByRole('status')).toHaveText('On');
  expect(await registered(page)).toEqual(['dana']);
  await page.getByRole('button', { name: 'Back to inbox' }).click();

  await addSecond(page);
  await expect.poll(() => registered(page)).toEqual(['dana', 'mara']);
  await openSettings(page);
  await expect(settings.getByRole('status')).toHaveText('On for every account');

  await page.getByRole('button', { name: 'Sign out of mara' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out' }).click();
  await expect(row(page, DANA)).toBeVisible();
  expect(await registered(page)).toEqual(['dana']);
  expect(await subscribed(page)).toBe(true);

  await addSecond(page);
  await expect.poll(() => registered(page)).toEqual(['dana', 'mara']);
  await openSettings(page);
  await settings.getByRole('button', { name: 'Disable notifications' }).click();
  await expect(settings.getByRole('status')).toHaveText('Off');
  expect(await registered(page)).toEqual([]);
  expect(await subscribed(page)).toBe(false);
  // Off stays off for both, and one press turns both on.
  await page.reload();
  await expect(settings.getByRole('status')).toHaveText('Off');
  await settings.getByRole('button', { name: 'Enable notifications' }).click();
  await expect(settings.getByRole('status')).toHaveText('On for every account');
  expect(await registered(page)).toEqual(['dana', 'mara']);
});

test('a partial notification enable stays visible and can be disabled without reopening Settings', async ({ page, context }) => {
  await act(page, 'accounts', { push: true });
  await allowPush(context);
  await signInFirst(page);
  await addSecond(page);
  await page.route('**/v2/browser-push/subscription', async (route) => {
    const request = route.request();
    if (request.method() === 'PUT' && request.headers()['harklight-account'] === 'mara') {
      await route.fulfill({ status: 503 });
    } else {
      await route.continue();
    }
  });
  await openSettings(page);
  const settings = page.getByRole('region', { name: 'Notifications' });
  await settings.getByRole('button', { name: 'Enable notifications' }).click();
  await expect(settings.getByText('Could not enable notifications. Try again.')).toBeVisible();
  await expect(settings.getByText('On for some accounts')).toBeVisible();
  expect(await registered(page)).toEqual(['dana']);
  await settings.getByRole('button', { name: 'Disable notifications' }).click();
  await expect(settings.getByRole('status')).toHaveText('Off');
  expect(await registered(page)).toEqual([]);
  expect(await subscribed(page)).toBe(false);
});

test('a notification for the account that is not open opens that account at that message', async ({ page }) => {
  await act(page, 'accounts', { push: true });
  await signInFirst(page);
  await addSecond(page);
  const notice = await act(page, 'notify', { person: 'dana', title: DANA });
  await page.goto(`/inbox?account=${notice.person_id}&notification=${notice.intent_id}`);
  await expect(page.getByRole('heading', { name: DANA })).toBeVisible();
  await expect(page).toHaveURL(/\/inbox\?account=dana$/);
  // It opens once: leaving this account and coming back does not open it again.
  await switchTo(page, 'mara');
  await expect(row(page, MARA)).toBeVisible();
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
  await expect(page.getByRole('heading', { name: DANA })).toHaveCount(0);
  // Named as the wrong account it opens nothing.
  await page.goto(`/inbox?account=mara&notification=${notice.intent_id}`);
  await expect(page.getByText('This question is unavailable in this account.')).toBeVisible();
});

test('an existing unscoped sign-in opens its own account on the first visit', async ({ page, context }) => {
  // An older Web tab has the newest sign-in cookie and an unscoped address.
  await signInWithoutAccount(page);
  await expect(page).toHaveURL(/\/inbox\?account=dana$/);
  expect((await context.cookies()).some(({ name }) => name === 'harklight-a-dana')).toBe(true);
  await addSecond(page);
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
});

test('an Add account started with the previous config finishes after rollout', async ({ page }) => {
  await page.route('**/app/config.json', async (route) => {
    const response = await route.fetch();
    const config = await response.json();
    await route.fulfill({ response, json: { ...config, flags: { ...config.flags, severalAccounts: true } } });
  });
  await signInFirst(page);
  await openSettings(page);
  await page.getByRole('link', { name: 'Sign in to another account' }).click();
  await page.unroute('**/app/config.json');
  await page.getByRole('button', { name: 'Sign in as mara' }).click();
  await expect(page.getByRole('dialog', { name: 'Name this account' })).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(row(page, MARA)).toBeVisible();
  await switchTo(page, 'Northwind');
  await expect(row(page, DANA)).toBeVisible();
});

test('an older Server preserves unscoped sign-in and Settings', async ({ page }) => {
  await page.route('**/v2/browser-accounts', (route) =>
    route.fulfill({ status: 404, json: { error: 'not_found', retryable: false } }));
  await signInWithoutAccount(page);
  await openSettings(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole('region', { name: 'Accounts' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Plan and billing' })).toHaveAttribute('href', '/account/billing');
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('a signed-out older Server uses the ordinary session-ended path', async ({ page }) => {
  await page.route('**/v2/browser-accounts', (route) =>
    route.fulfill({ status: 401, json: { error: 'unauthorized', retryable: false } }));
  await page.goto('/inbox');
  await expect(page).toHaveURL(/\/devices$/);
});

test('a named URL stays closed if discovery is unavailable on an older Server', async ({ page }) => {
  await signInFirst(page);
  await page.route('**/v2/browser-accounts', (route) =>
    route.fulfill({ status: 404, json: { error: 'not_found', retryable: false } }));
  await page.goto('/inbox?account=mara');
  await expect(page.getByRole('heading', { name: 'Harklight could not connect' })).toBeVisible();
  await expect(page).toHaveURL(/account=mara$/);
  await expect(row(page, DANA)).toHaveCount(0);
});

for (const path of ['/inbox', '/inbox?account=dana']) {
  test(`a temporary discovery error on ${path} offers a retry without changing account`, async ({ page }) => {
    await signInFirst(page);
    await page.route('**/v2/browser-accounts', (route) =>
      route.fulfill({ status: 503, json: { error: 'retry_later', retryable: true } }), { times: 1 });
    await page.goto(path);
    await expect(page.getByRole('heading', { name: 'Harklight could not connect' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${path.replace('?', '\\?')}$`));
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(row(page, DANA)).toBeVisible();
    await expect(page).toHaveURL(/account=dana$/);
  });
}
