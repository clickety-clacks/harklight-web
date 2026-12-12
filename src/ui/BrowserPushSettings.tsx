import { useEffect, useState } from 'preact/hooks';
import { disableBrowserPush, enableBrowserPush, preparePushRegistration, readPushAvailability, StalePushSession, type PushAvailability } from '../v2/browserPush';

/** iPhone and iPad Safari allow notifications only for a web app added to the Home Screen. */
function homeScreenNeeded(): boolean {
  const agent = navigator.userAgent;
  const apple = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
  const safari = /Safari\//.test(agent) && !/CriOS|FxiOS|EdgiOS|OPiOS/.test(agent);
  const installed = (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    matchMedia('(display-mode: standalone)').matches;
  return apple && safari && !installed;
}

export function BrowserPushSettings({ apiPath }: { apiPath: string }) {
  const [binding, setBinding] = useState<PushAvailability | null>(null);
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
        const availability = await readPushAvailability(apiPath);
        if (!active) return;
        setBinding(availability);
        if (!availability.supported) return;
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
  }, [apiPath, supported]);

  async function refreshAfterStaleSession() {
    setBinding(null);
    try {
      const availability = await readPushAvailability(apiPath);
      if (registration) setSubscription(await registration.pushManager.getSubscription());
      setBinding(availability);
      setMessage('Your sign-in changed. Choose again to update notifications.');
    } catch {
      setMessage('Notification settings are unavailable. Reopen Settings to try again.');
    }
  }

  async function enable() {
    if (!registration || !binding?.public_key || !binding.session_guard) return;
    setBusy(true);
    setMessage('');
    try {
      const result = await enableBrowserPush(apiPath, registration, binding.public_key, binding.session_guard, subscription);
      setSubscription(result.subscription);
      setBinding(result.binding);
    } catch (error) {
      if (error instanceof StalePushSession) await refreshAfterStaleSession();
      else setMessage(Notification.permission === 'denied'
        ? 'Notifications are blocked in your browser settings.'
        : 'Could not enable notifications. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!binding?.session_guard) return;
    setBusy(true);
    setMessage('');
    try {
      const cleaned = await disableBrowserPush(apiPath, binding.session_guard);
      setBinding(current => current && ({ ...current, subscription_id: null }));
      setSubscription(null);
      if (!cleaned) setMessage('Delivery is off. Browser subscription cleanup could not finish.');
    } catch (error) {
      if (error instanceof StalePushSession) await refreshAfterStaleSession();
      else setMessage('Could not disable notifications. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const bound = !!binding?.subscription_id;
  const enabled = bound && !!subscription && permission === 'granted';
  const status = !supported
    ? homeScreenNeeded() ? 'To get notifications, tap Share, then Add to Home Screen.' : 'Unavailable in this browser'
    : binding?.supported === false ? 'Unavailable on this server'
    : permission === 'denied' ? 'Blocked in browser settings'
    : !binding ? (message ? 'Unavailable' : 'Checking…')
    : enabled ? 'On' : bound ? 'Needs browser permission or setup' : 'Off';

  return (
    <section class="group" aria-labelledby="g-notifications">
      <h2 id="g-notifications" class="label group-title">Notifications</h2>
      <div class="grow">
        <span class="grow-l grow-l--keep">This browser</span>
        <span class="grow-v" role="status">{status}</span>
      </div>
      {registration && binding?.public_key && permission !== 'denied' && !enabled && (
        <button type="button" class="btn btn--bordered" disabled={busy} onClick={enable}>Enable notifications</button>
      )}
      {bound && (
        <button type="button" class="btn btn--bordered" disabled={busy} onClick={disable}>Disable notifications</button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
