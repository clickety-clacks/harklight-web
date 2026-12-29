import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Server web-client CSP, with the agreed frame-src addition.
const PAGE_CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data:; manifest-src 'self'; base-uri 'none'; frame-ancestors 'none'; frame-src 'self'";
const FRAME_CSP = readFileSync('public/inline-frame.html', 'utf8').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)![1];

const control = (page: Page, action: string, data: object = {}) => page.request.post(`/__fake/${action}`, { data });
async function open(page: Page, html?: string, extra: object = {}) {
  await control(page, 'reset');
  await control(page, 'send', { message: {
    sender_id: 'agent:widget', message_id: 'widget', title: 'Inline widget',
    message_type: 'request', body: 'Fallback **body**', ...extra,
    ...(html === undefined ? {} : { html }),
  } });
  await page.goto('/inbox');
  await page.getByTestId('row').filter({ hasText: 'Inline widget' }).first().click();
}

for (const selfHosted of [false, true]) {
  for (const colorScheme of ['light', 'dark'] as const) {
    test(`self-contained widget runs in isolation and follows ${colorScheme} appearance (${selfHosted ? 'self-hosted headers' : 'meta CSP only'})`, async ({ page, context, baseURL }) => {
      if (selfHosted) {
        await page.route('**/*', async (route) => {
          if (route.request().resourceType() !== 'document') return route.continue();
          const response = await route.fetch();
          const policy = new URL(route.request().url()).pathname === '/app/inline-frame.html' ? FRAME_CSP : PAGE_CSP;
          await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
        });
      }
      await page.emulateMedia({ colorScheme });
      await context.addCookies([{ name: 'parent_test', value: 'private', url: baseURL! }]);
      const requests: string[] = [];
      page.on('request', (request) => {
        if (request.url().startsWith('https://example.invalid/')) requests.push(request.url());
      });
      await open(page, `<h3>Interactive chart</h3><button onclick="document.querySelector('output').textContent = 'Clicked'">Run widget</button><output>Ready</output>
        <p id="dom"></p><p id="cookies"></p><p id="network"></p>
        <script>
          try { parent.document.body; document.querySelector('#dom').textContent = 'DOM accessible'; }
          catch { document.querySelector('#dom').textContent = 'DOM isolated'; }
          try { document.cookie; document.querySelector('#cookies').textContent = 'Cookies accessible'; }
          catch { document.querySelector('#cookies').textContent = 'Cookies isolated'; }
          fetch('https://example.invalid/widget').then(() => document.querySelector('#network').textContent = 'Network accessible', () => document.querySelector('#network').textContent = 'Network blocked');
        </script>`);
      const iframe = page.locator('.detail iframe.inline-html');
      const frame = page.frameLocator('.detail iframe.inline-html');
      await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
      await expect(iframe).toHaveAttribute('src', '/app/inline-frame.html');
      await expect(frame.getByRole('heading', { name: 'Interactive chart' })).toBeVisible();
      await expect(frame.locator('#dom')).toHaveText('DOM isolated');
      await expect(frame.locator('#cookies')).toHaveText('Cookies isolated');
      await expect(frame.locator('#network')).toHaveText('Network blocked');
      expect(requests).toEqual([]);
      await frame.getByRole('button', { name: 'Run widget' }).click();
      await expect(frame.locator('output')).toHaveText('Clicked');
      await expect(page.locator('.detail .msg-body')).toHaveCount(0);
      expect(await frame.locator('html').evaluate((el) => getComputedStyle(el).colorScheme)).toBe(colorScheme);
      const expectedColor = colorScheme === 'dark' ? 'rgb(250, 246, 233)' : 'rgb(53, 31, 55)';
      expect(await frame.locator('html').evaluate((el) => getComputedStyle(el).color)).toBe(expectedColor);
      await expect.poll(() => iframe.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(32);
      await frame.locator('body').evaluate((el) => { el.innerHTML = '<div style="height:1200px">Tall</div>'; });
      await expect(iframe).toHaveCSS('height', '800px');
      expect(await frame.locator('html').evaluate((el) => el.scrollHeight > window.innerHeight)).toBe(true);
      await frame.locator('body').evaluate((el) => { el.innerHTML = '<div style="height:100px">Short</div>'; });
      await expect(iframe).toHaveCSS('height', '100px');
    });
  }
}

test('no HTML keeps Markdown fallback, blank HTML falls back, revisions replace their content', async ({ page }) => {
  await open(page);
  await expect(page.locator('.detail .msg-body strong')).toHaveText('body');
  await expect(page.locator('.inline-html')).toHaveCount(0);
  await control(page, 'revise', { title: 'Inline widget', message: { html: '<p>Revision two</p>' } });
  await page.reload();
  await page.getByTestId('row').filter({ hasText: 'Inline widget' }).first().click();
  await expect(page.frameLocator('.inline-html').getByText('Revision two')).toBeVisible();
  await control(page, 'revise', { title: 'Inline widget', message: { html: '' } });
  await page.reload();
  await page.getByTestId('row').filter({ hasText: 'Inline widget' }).first().click();
  await expect(page.locator('.inline-html')).toHaveCount(0);
  await expect(page.locator('.detail .msg-body strong')).toHaveText('body');
  await control(page, 'revise', { title: 'Inline widget', message: { html: '  \n\t  ' } });
  await page.reload();
  await page.getByTestId('row').filter({ hasText: 'Inline widget' }).first().click();
  await expect(page.locator('.inline-html')).toHaveCount(0);
  await expect(page.locator('.detail .msg-body strong')).toHaveText('body');
  await control(page, 'revise', { title: 'Inline widget', message: { html: null } });
  await page.reload();
  await page.getByTestId('row').filter({ hasText: 'Inline widget' }).first().click();
  await expect(page.locator('.detail .msg-body strong')).toHaveText('body');
});

test('progress messages render HTML too', async ({ page }) => {
  await open(page, '<p>Progress widget</p>', {
    message_type: 'fyi', progress: { percent: 20, stage: 'Working', segments: [] },
  });
  await expect(page.frameLocator('.inline-html').getByText('Progress widget')).toBeVisible();
});
