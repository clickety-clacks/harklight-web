import { createHash, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { API_VERSION } from '../../src/v2/version';
import { startPushProvider } from './support/push-provider';
import { expect, leaveOutIf, readStack, requireServerRelease, test, withServerEnvironment } from './support/stack';

// The default headless shell does not grant notification permission.
const server = readStack().servers[process.env.HARKLIGHT_E2E_SERVER ?? 'main'];
const certificate = new X509Certificate(readFileSync(join(server.state_dir, 'tls/server.pem')));
const fingerprint = createHash('sha256').update(certificate.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const pushTest = test.extend<{ provider: Awaited<ReturnType<typeof startPushProvider>> }>({
  provider: [async ({ world }, use) => {
    requireServerRelease(80, 'Web Push sender and preview');
    leaveOutIf(server.settings?.ATTENTION_SERVER_SIGN_IN_S1 !== '1',
      'This stack was started without durable browser sign-in, which Web Push needs.');

    // Enroll before changing the Server's environment. Fixture teardown still
    // restores the Server if the test body has used up its timeout.
    await world.agent();
    const scratch = mkdtempSync(join(tmpdir(), 'harklight-web-push-'));
    try {
      const provider = await startPushProvider(scratch);
      try {
        await withServerEnvironment(provider.env, () => use(provider));
      } finally {
        await provider.close();
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, { timeout: 120_000 }],
});

pushTest.use({
  channel: 'chromium',
  launchOptions: {
    args: [`--ignore-certificate-errors-spki-list=${fingerprint}`],
    // Use Chromium's notification store rather than a host desktop service.
    env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: 'disabled:' },
  },
});

pushTest('a real Server sends the sender name and preview that the browser displays', { tag: ['@push'] }, async ({ page, world, provider }) => {
  const agent = await world.agent();
  await world.signIn(page);
  const origin = new URL(server.web_url).origin;
  await page.context().grantPermissions(['notifications'], { origin });
  await page.goto('/inbox');
  const devtools = await page.context().newCDPSession(page);
  let registrationId: string | undefined;
  devtools.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
    registrationId = registrations.find(registration => !registration.isDeleted && registration.scopeURL === origin + '/app/')?.registrationId ?? registrationId;
  });
  await devtools.send('ServiceWorker.enable');
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/app/push-worker.js', { scope: '/app/' });
  });
  await expect.poll(() => registrationId).toBeTruthy();
  await expect.poll(() => page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistration('/app/'))?.active?.state)).toBe('activated');

  const subscription = '/v2/browser-push/subscription';
  const headers = { 'Harklight-Api-Version': API_VERSION };
  const status = await page.request.get(subscription, { headers });
  expect(status.ok()).toBe(true);
  const available = await status.json();
  expect(available.supported).toBe(true);
  const put = await page.request.put(subscription, {
    headers: { ...headers, Origin: origin, 'Harklight-Push-Session': available.session_guard },
    data: provider.subscription,
  });
  expect(put.ok(), await put.text()).toBe(true);

  const body = 'Can we move the reservation to Thursday?';
  const sent = await agent.send({ from: 'Booking desk', title: 'Reservation question', body, reply: true });
  await expect.poll(() => provider.payloads.length, { timeout: 15_000 }).toBe(1);
  const data = provider.payloads[0];
  const payload = JSON.parse(data);
  expect(payload).toMatchObject({ title: 'Booking desk', body, intent_id: expect.any(String) });
  const intent = await page.request.get(`/v2/browser-push/intents/${payload.intent_id}`, { headers });
  expect(intent.ok()).toBe(true);
  expect((await intent.json()).item_id).toBe(sent.itemId);

  // The test provider replaces browser-vendor transport, forwarding the
  // exact decrypted bytes to the installed, unmodified Web worker.
  await devtools.send('ServiceWorker.deliverPushMessage', { origin, registrationId: registrationId!, data });
  await expect.poll(() => page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration('/app/');
    return (await registration!.getNotifications()).map(({ title, body }) => ({ title, body }));
  })).toEqual([{ title: 'Booking desk', body }]);
});
