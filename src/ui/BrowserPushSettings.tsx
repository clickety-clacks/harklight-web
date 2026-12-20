import { useEffect, useState } from 'preact/hooks';
import { disableBrowserPush, enableBrowserPush, preparePushRegistration, readPushAvailability, StalePushSession, subscribeBrowser, unsubscribeBrowser, type PushAvailability } from '../v2/browserPush';

/** iPhone and iPad Safari allow notifications only for a web app added to the Home Screen. */
function homeScreenNeeded(): boolean {
  const agent = navigator.userAgent;
  const apple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(agent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(agent);
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: standalone)').matches;
  return apple && safari && !installed;
}

/** One switch for the browser: it covers every account signed in here. */
export function BrowserPushSettings({ apiPath, accounts = [null] }: { apiPath: string; accounts?: (string | null)[] }) {
  // One per account, in order.
  const [bindings, setBindings] = useState<PushAvailability[] | null>(null);
  const read = () => Promise.all(accounts.map((account) => readPushAvailability(apiPath, account)));
  const everyone = accounts.join('\u0000');
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const supported = isSecureContext && 'Notification' in window && 'PushManager' in window &&
    'serviceWorker' in navigator;
  const permission = supported ? Notification.permission : 'denied';

  useEffect(() => {
    if (!supported) return;
    let active = true;
    void (async () => {
      try {
        const availability = await read();
        if (!active) return;
        setBindings(availability);
        if (!availability.every((b) => b.supported)) return;
        const worker = await preparePushRegistration();
        const local = await worker.pushManager.getSubscription();
        if (active) {
          setRegistration(worker);
          setSubscription(local);
        }
      } catch {
        if (active) setMessage('Notification settings are unavailable. Reopen Settings to try again.');
      }
    })();
    return () => { active = false; };
  }, [apiPath, supported, everyone]);

  async function refreshAfterStaleSession() {
    try {
      const availability = await read();
      if (registration) setSubscription(await registration.pushManager.getSubscription());
      setBindings(availability);
      setMessage('Your sign-in changed. Choose again to update notifications.');
    } catch {
      setMessage('Notification settings are unavailable. Reopen Settings to try again.');
    }
  }

  async function enable() {
    if (!registration || !key || !bindings) return;
    setBusy(true);
    setMessage('');
    try {
      // Subscribe first, on the click path, without awaiting unrelated preparation.
      const local = subscription ?? await subscribeBrowser(registration, key);
      setSubscription(local);
      const results = await Promise.allSettled(
        bindings.map((b, i) => enableBrowserPush(apiPath, accounts[i], b.session_guard!, local)),
      );
      // Keep successful registrations even when another account fails. A
      // failed response may also have followed a write that reached the Server.
      const updated = results.map((result, i) => result.status === 'fulfilled' ? result.value : bindings[i]);
      setBindings(updated);
      if (results.some((result) => result.status === 'rejected' && result.reason instanceof StalePushSession)) {
        await refreshAfterStaleSession();
        return;
      }
      if (results.some((result) => result.status === 'rejected')) {
        if (accounts.length > 1) {
          setBindings(await Promise.all(results.map((result, i) => result.status === 'fulfilled'
            ? result.value
            : readPushAvailability(apiPath, accounts[i]).catch(() => updated[i]))));
        }
        setMessage('Could not enable notifications. Try again.');
      }
    } catch {
      setMessage(Notification.permission === 'denied'
        ? 'Notifications are blocked in your browser settings.'
        : 'Could not enable notifications. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!bindings) return;
    setBusy(true);
    setMessage('');
    try {
      await Promise.all(bindings.map((b, i) => b.subscription_id && disableBrowserPush(apiPath, accounts[i], b.session_guard!)));
      const cleaned = await unsubscribeBrowser();
      setBindings(bindings.map((b) => ({ ...b, subscription_id: null })));
      setSubscription(null);
      if (!cleaned) setMessage('Delivery is off. Browser subscription cleanup could not finish.');
    } catch (error) {
      if (error instanceof StalePushSession) await refreshAfterStaleSession();
      else setMessage('Could not disable notifications. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const key = bindings?.[0].public_key;
  const bound = !!bindings?.some((b) => b.subscription_id);
  const enabled = !!bindings?.every((b) => b.subscription_id) && !!subscription && permission === 'granted';
  const status = !supported
    ? homeScreenNeeded() ? 'To get notifications, tap Share, then Add to Home Screen.' : 'Unavailable in this browser'
    : bindings?.some((b) => !b.supported) ? 'Unavailable on this server'
    : permission === 'denied' ? 'Blocked in browser settings'
    : !bindings ? (message ? 'Unavailable' : 'Checking…')
    : enabled ? accounts.length > 1 ? 'On for every account' : 'On'
    : bound && subscription && accounts.length > 1 ? 'On for some accounts'
    : bound ? 'Needs browser permission or setup' : 'Off';

  return (
    <section class="group" aria-labelledby="g-notifications">
      <h2 id="g-notifications" class="label group-title">Notifications</h2>
      <div class="grow">
        <span class="grow-l grow-l--keep">This browser</span>
        <span class="grow-v" role="status">{status}</span>
      </div>
      {registration && key && permission !== 'denied' && !enabled && (
        <button type="button" class="btn btn--bordered" disabled={busy} onClick={enable}>Enable notifications</button>
      )}
      {bound && (
        <button type="button" class="btn btn--bordered" disabled={busy} onClick={disable}>Disable notifications</button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
