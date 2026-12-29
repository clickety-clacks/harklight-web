import { API_VERSION } from '../../src/v2/version';
import { expect, leaveOutIf, test } from './support/stack';

test('a message with inline HTML shows it in an isolated frame, with the body as fallback elsewhere', { tag: ['@inbox'] }, async ({ page, world }) => {
  const agent = await world.agent('Report builder');
  await world.signIn(page);
  const me = await page.request.get('/v2/me', { headers: { 'Harklight-Api-Version': API_VERSION } });
  leaveOutIf(!(await me.json()).features?.message_html, 'This Server does not keep message HTML (features.message_html)');

  const sent = await agent.send({
    title: 'Quarterly chart', body: 'Fallback body text', reply: true,
    html: `<h3>Interactive chart</h3><button onclick="document.querySelector('output').textContent='Clicked'">Run widget</button><output>Ready</output>
      <p id="net"></p><script>fetch('https://example.invalid/x').then(() => net.textContent = 'open', () => net.textContent = 'blocked');</script>`,
  });
  // The Server keeps the HTML and the body side by side.
  expect((await agent.message(sent)).message.html).toContain('Interactive chart');

  await page.getByTestId('row').filter({ hasText: sent.title }).click();
  const iframe = page.locator('.detail iframe.inline-html');
  const frame = page.frameLocator('.detail iframe.inline-html');
  await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame.getByRole('heading', { name: 'Interactive chart' })).toBeVisible();
  await expect(frame.locator('#net')).toHaveText('blocked');
  await frame.getByRole('button', { name: 'Run widget' }).click();
  await expect(frame.locator('output')).toHaveText('Clicked');
  await expect(page.locator('.detail .msg-body')).toHaveCount(0);
  // The list preview keeps using the title.
  await expect(page.getByTestId('row').filter({ hasText: sent.title })).toBeVisible();
});

test('a message without HTML still shows its body', { tag: ['@inbox'] }, async ({ page, world }) => {
  const agent = await world.agent('Report builder');
  await world.signIn(page);
  const sent = await agent.send({ title: 'Plain note', body: 'Just **text**', reply: true });
  await page.getByTestId('row').filter({ hasText: sent.title }).click();
  await expect(page.locator('.detail .msg-body strong')).toHaveText('text');
  await expect(page.locator('.inline-html')).toHaveCount(0);
});
