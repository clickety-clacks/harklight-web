import { API_VERSION } from './version';

export type PushAvailability = {
  supported: boolean;
  public_key: string | null;
  subscription_id: string | null;
  session_guard: string | null;
};

const unavailable: PushAvailability = { supported: false, public_key: null, subscription_id: null, session_guard: null };

export class StalePushSession extends Error {}

function subscriptionRequest(
  apiPath: string, method: 'GET' | 'PUT' | 'DELETE', sessionGuard?: string, subscription?: PushSubscription,
) {
  const headers: Record<string, string> = { 'harklight-api-version': API_VERSION, accept: 'application/json' };
  if (sessionGuard) headers['Harklight-Push-Session'] = sessionGuard;
  if (subscription) headers['content-type'] = 'application/json';
  return fetch(`${apiPath}/browser-push/subscription`, {
    method, credentials: 'same-origin', cache: 'no-store', redirect: 'manual', headers,
    body: subscription ? JSON.stringify(subscription.toJSON()) : undefined,
  });
}

async function readBinding(response: Response): Promise<PushAvailability> {
  const binding: PushAvailability | null = await response.json();
  return binding?.supported === true && typeof binding.session_guard === 'string' && binding.session_guard
    ? binding : unavailable;
}

export async function readPushAvailability(apiPath: string): Promise<PushAvailability> {
  const response = await subscriptionRequest(apiPath, 'GET');
  if (response.status === 404) return unavailable;
  if (!response.ok) throw new Error('Notification settings are unavailable');
  return readBinding(response);
}

/** Fetches a newer worker for a browser that already has one. Left alone, the
 * browser checks only when a push arrives, and shows that push with the old one. */
export async function updatePushWorker(): Promise<void> {
  try {
    await (await navigator.serviceWorker?.getRegistration('/app/'))?.update();
  } catch {
    // The browser's own check still applies.
  }
}

export async function preparePushRegistration(): Promise<ServiceWorkerRegistration> {
  const registration = await navigator.serviceWorker.register('/app/push-worker.js', { scope: '/app/' });
  if (registration.active?.state === 'activated') return registration;
  // Inbox and Settings are outside /app/; ready would wait for a different scope.
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw new Error('Notification worker is unavailable');
  await new Promise<void>((resolve, reject) => {
    const stateChanged = () => {
      if (worker.state === 'activated' || worker.state === 'redundant') {
        worker.removeEventListener('statechange', stateChanged);
        if (worker.state === 'activated') resolve();
        else reject(new Error('Notification worker is unavailable'));
      }
    };
    worker.addEventListener('statechange', stateChanged);
    stateChanged();
  });
  return registration;
}

export async function enableBrowserPush(
  apiPath: string, registration: ServiceWorkerRegistration, key: string, sessionGuard: string,
  existing: PushSubscription | null,
): Promise<{ binding: PushAvailability; subscription: PushSubscription }> {
  // Keep subscribe on the click path, without awaiting unrelated preparation.
  const subscription = existing ?? await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: Uint8Array.from(atob(key.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0)),
  });
  const response = await subscriptionRequest(apiPath, 'PUT', sessionGuard, subscription);
  if (response.status === 409) throw new StalePushSession();
  if (response.status !== 200) throw new Error('Could not enable notifications');
  return { binding: await readBinding(response), subscription };
}

export async function disableBrowserPush(apiPath: string, sessionGuard: string): Promise<boolean> {
  const response = await subscriptionRequest(apiPath, 'DELETE', sessionGuard);
  if (response.status === 409) throw new StalePushSession();
  if (response.status !== 204) throw new Error('Could not disable notifications');
  try {
    const registration = await navigator.serviceWorker.getRegistration('/app/');
    if (registration?.scope !== new URL('/app/', location.origin).href) return true;
    const subscription = await registration?.pushManager.getSubscription();
    if (subscription && !await subscription.unsubscribe()) {
      return !await registration.pushManager.getSubscription();
    }
    return true;
  } catch {
    // Server delivery is off even if browser cleanup could not finish.
    return false;
  }
}

export type NotificationOpenResult = 'opened' | 'unavailable' | 'sign-in-required' | 'failed';

export function takeNotificationIntent(): string | null {
  const url = new URL(location.href);
  if (url.pathname !== '/inbox' || !url.searchParams.has('notification')) return null;
  const intent = url.searchParams.get('notification');
  url.searchParams.delete('notification');
  history.replaceState(history.state, '', url);
  return intent || null;
}
