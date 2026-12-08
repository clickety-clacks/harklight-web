import { expect, test, type Page } from '@playwright/test';

async function account(page: Page, eligible: boolean | undefined) {
  await page.request.post('/__fake/reset');
  await page.route('**/account/web-settings.json', (route) =>
    route.fulfill({ json: { admin_url: null, first_agent_prompt: eligible } }));
  await page.context().route('**/components', (route) => {
    eligible = false;
    return route.fulfill({ contentType: 'text/html', body: '<h1>Agent setup</h1>' });
  });
}

for (const width of [390, 1280]) {
  test(`fresh account opens agent setup and stays prompted only until the visit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await account(page, true);
    await page.goto('/inbox');
    const prompt = page.getByRole('dialog', { name: 'Connect your first agent' });
    await expect(prompt).toBeVisible();
    await prompt.getByRole('link', { name: 'Connect an agent' }).click();
    await expect(page).toHaveURL(/\/components$/);
    await expect(page.getByRole('heading', { name: 'Agent setup' })).toBeVisible();
    await page.goto('/inbox');
    const settings = page.waitForResponse('**/account/web-settings.json');
    await page.reload();
    await settings;
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(prompt).toHaveCount(0);
  });
}

test('dismissal keeps Settings entry usable and a Settings visit suppresses later prompts', async ({ page }) => {
  await account(page, true);
  await page.goto('/inbox');
  const prompt = page.getByRole('dialog', { name: 'Connect your first agent' });
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(prompt).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings' }).click();
  const popup = page.waitForEvent('popup');
  await page.getByRole('link', { name: 'Connect an agent' }).click();
  await expect(await popup).toHaveURL(/\/components$/);
  await page.goto('/inbox');
  const settings = page.waitForResponse('**/account/web-settings.json');
  await page.reload();
  await settings;
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(prompt).toHaveCount(0);
});

for (const eligible of [false, undefined]) {
  test(`suppresses the prompt when eligibility is ${eligible}`, async ({ page }) => {
    await account(page, eligible);
    const settings = page.waitForResponse('**/account/web-settings.json');
    await page.goto('/inbox');
    await settings;
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Connect your first agent' })).toHaveCount(0);
  });
}

for (const viewport of [{ width: 390, height: 850 }, { width: 1280, height: 850 }]) {
  test(`integrated setup keeps the signed-in shell at ${viewport.width}px`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme: viewport.width === 390 ? 'dark' : 'light' });
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.request.post('/__fake/reset');
    await page.route('**/app/config.json', (route) => route.fulfill({ json: {
      flags: { webClient: true },
      componentsPath: '/connect-agent',
      connectAgentContentPath: '/api/connect-agent',
    } }));
    let eligible = true;
    await page.route('**/account/web-settings.json', (route) =>
      route.fulfill({ json: { first_agent_prompt: eligible, first_agent_prompt_csrf_token: 'fixture-token' } }));
    const actions: string[] = [];
    await page.route('**/account/first-agent-prompt', (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().headers()['x-csrftoken']).toBe('fixture-token');
      const { action } = route.request().postDataJSON();
      actions.push(action);
      eligible = false;
      return route.fulfill({ status: 204 });
    });
    const command = 'brew install example/tap/harklight-agent';
    await page.route('**/api/connect-agent', (route) =>
      route.fulfill({ json: {
        install_command: command,
        releases_url: 'https://example.com/releases',
        devices_url: '/devices',
        invitation_label: 'Create Agent invitation',
        enrollment_mode: 'agent_only',
        skills: [{ label: 'Hosted Agent guide', url: '/agent-skills/guide.md', version: '1.0' }],
        setup_links: [],
      } }));
    await page.goto('/inbox');
    await page.getByRole('dialog').getByRole('link', { name: 'Connect an agent' }).click();
    await expect(page).toHaveURL(/\/connect-agent$/);
    await expect(page.getByRole('heading', { name: 'Connect an agent', exact: true })).toBeVisible();
    await expect(page.getByText('Create Agent invitation', { exact: true })).toBeVisible();
    await expect(page.getByText(/sender IDs begin with/)).toHaveCount(0);
    await expect.poll(() => actions).toEqual(['opened']);
    await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Open Connections' })).toHaveAttribute('href', '/devices');
    await page.getByRole('button', { name: 'Copy install command' }).click();
    await expect(page.getByText('Copied', { exact: true })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
    await page.getByRole('link', { name: 'Back to inbox' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const settings = page.waitForResponse('**/account/web-settings.json');
    await page.reload();
    await settings;
    await expect(page.getByTestId('row').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('link', { name: 'Connect an agent' }).click();
    await expect(page).toHaveURL(/\/connect-agent$/);
  });
}

test('failed integrated setup does not mark it opened and dismissal posts once', async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.route('**/app/config.json', (route) => route.fulfill({ json: {
    flags: { webClient: true },
    componentsPath: '/connect-agent',
    connectAgentContentPath: '/api/connect-agent',
  } }));
  await page.route('**/account/web-settings.json', (route) =>
    route.fulfill({ json: { first_agent_prompt: true, first_agent_prompt_csrf_token: 'fixture-token' } }));
  await page.route('**/api/connect-agent', (route) => route.fulfill({ status: 503 }));
  const actions: string[] = [];
  await page.route('**/account/first-agent-prompt', (route) => {
    actions.push(route.request().postDataJSON().action);
    return route.fulfill({ status: 503 });
  });
  await page.goto('/inbox');
  const prompt = page.getByRole('dialog', { name: 'Connect your first agent' });
  await prompt.getByRole('link', { name: 'Connect an agent' }).click();
  await expect(page.getByRole('alert')).toContainText('Agent setup couldn’t load.');
  expect(actions).toEqual([]);
  await page.getByRole('link', { name: 'Back to inbox' }).click();
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await expect.poll(() => actions).toEqual(['dismissed']);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Back to inbox' }).click();
  await expect(prompt).toHaveCount(0);  const settings = page.waitForResponse('**/account/web-settings.json');
  await page.reload();
  await settings;
  await expect(page.getByTestId('row').first()).toBeVisible();
  await expect(prompt).toHaveCount(0);
});

for (const from of ['inbox', 'settings', 'direct'] as const) {
  test(`Back to inbox from setup reached via ${from} never leaves setup behind browser Back`, async ({ page }) => {
    await page.request.post('/__fake/reset');
    await page.route('**/app/config.json', (route) => route.fulfill({ json: {
      flags: { webClient: true },
      componentsPath: '/connect-agent',
      connectAgentContentPath: '/api/connect-agent',
    } }));
    await page.route('**/account/web-settings.json', (route) =>
      route.fulfill({ json: { first_agent_prompt: from === 'inbox', first_agent_prompt_csrf_token: 'fixture-token' } }));
    await page.route('**/account/first-agent-prompt', (route) => route.fulfill({ json: { ok: true } }));
    let setupLoads = 0;
    await page.route('**/api/connect-agent', (route) => {
      setupLoads += 1;
      return route.fulfill({ json: {
        install_command: 'brew install example/agent',
        releases_url: 'https://example.com/releases',
        devices_url: '/devices',
        invitation_label: 'Create Agent invitation',
        sender_prefix: 'app:agent/',
        enrollment_mode: 'agent_only',
        skills: [],
        setup_links: [],
      } });
    });
    if (from === 'direct') {
      await page.goto('/connect-agent');
    } else {
      await page.goto('/inbox');
      await expect(page.getByTestId('row').first()).toBeVisible();
      if (from === 'inbox') {
        await page.getByRole('dialog', { name: 'Connect your first agent' }).getByRole('link', { name: 'Connect an agent' }).click();
      } else {
        // Leave from Replied, so Back to inbox must also switch the list.
        await page.getByRole('tab', { name: 'Replied' }).click();
        await expect(page.getByRole('tab', { name: 'Replied' })).toHaveAttribute('aria-selected', 'true');
        await page.getByRole('button', { name: 'Settings' }).click();
        await page.getByRole('link', { name: 'Connect an agent' }).click();
      }
    }
    await expect(page.getByText('Create Agent invitation', { exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Back to inbox' }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(page.getByRole('tab', { name: 'Inbox' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('row').first()).toBeVisible();
    const loads = setupLoads;
    await page.goBack();
    await expect(page).not.toHaveURL(/\/connect-agent$/);
    if (from === 'settings') await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    expect(setupLoads).toBe(loads);
  });
}


test('hosted account agent page opens in this tab from the prompt and Settings', async ({ page }) => {
  await page.request.post('/__fake/reset');
  await page.route('**/app/config.json', (route) => route.fulfill({ json: {
    flags: { webClient: true },
    componentsPath: '/account/agents',
  } }));
  await page.route('**/account/web-settings.json', (route) =>
    route.fulfill({ json: { first_agent_prompt: true, first_agent_prompt_csrf_token: 'fixture-token' } }));
  const actions: string[] = [];
  await page.route('**/account/first-agent-prompt', (route) => {
    expect(route.request().headers()['x-csrftoken']).toBe('fixture-token');
    actions.push(route.request().postDataJSON().action);
    return route.fulfill({ status: 204 });
  });
  await page.context().route('**/account/agents', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Connect your agents</h1>' }));
  await page.goto('/inbox');
  await page.getByRole('dialog', { name: 'Connect your first agent' }).getByRole('link', { name: 'Connect an agent' }).click();
  await expect(page).toHaveURL(/\/account\/agents$/);
  await expect(page.getByRole('heading', { name: 'Connect your agents' })).toBeVisible();
  await expect.poll(() => actions).toEqual(['opened']);
  await page.goto('/settings');
  const link = page.getByRole('link', { name: 'Connect an agent' });
  await expect(link).toHaveAttribute('href', '/account/agents');
  await expect(link).not.toHaveAttribute('target', /.*/);
  await link.click();
  await expect(page).toHaveURL(/\/account\/agents$/);
});
