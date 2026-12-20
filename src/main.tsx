import '@fontsource/fraunces/300.css';
import '@fontsource/fraunces/400.css';
import './ui/theme.css';
import './ui/app.css';
import { render } from 'preact';
import { applyPreview, loadConfig } from './config';
import { V2Session, type EventSourceLike } from './v2/session';
import { takeNotificationIntent, updatePushWorker } from './v2/browserPush';
import { Store } from './state/store';
import { App, NotYet } from './ui/App';
import { setProgressPage } from './state/inbox';

async function main() {
  let config = await loadConfig();
  try {
    config = applyPreview(config, location.hash, localStorage);
  } catch {
    // Storage can be unavailable; the flag then stays as configured.
  }
  if (location.hash === '#preview' || location.hash === '#preview-off') history.replaceState(history.state, '', location.pathname);
  // Typing #preview on an already open page changes only the hash; reload so it applies.
  window.addEventListener('hashchange', () => {
    if (location.hash === '#preview' || location.hash === '#preview-off') location.reload();
  });
  if (!config.flags.webClient) {
    // Off: no connection, no actions; only a notice.
    render(<NotYet config={config} />, document.getElementById('app')!);
    return;
  }
  setProgressPage(!!config.flags.progressSeen);
  if (config.flags.browserPush) void updatePushWorker();
  const store = new Store();
  const notificationIntent = config.flags.browserPush ? takeNotificationIntent() : null;
  let explicitSignIn = !!notificationIntent;
  // A Server page: without a sign-in the Server sends the browser to hosted
  // sign-in (A-3).
  const onSessionEnded = () => {
    if (!explicitSignIn) location.assign(config.sessionEndedPath);
  };
  // Harklight client API v2: fetch reads, one change feed, idempotent writes.
  const session = new V2Session({
    config,
    store,
    fetch: (...a) => fetch(...a),
    // Same origin: the sign-in cookie goes with it.
    eventSource: (url) => new EventSource(url) as unknown as EventSourceLike,
    onSessionEnded,
  });
  if (config.accountInfoPath) {
    fetch(config.accountInfoPath, { credentials: 'same-origin', redirect: 'manual' })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (j && typeof j.display_name === 'string') store.update((s) => (s.displayName = j.display_name));
      })
      .catch(() => undefined);
  }
  window.addEventListener('online', () => session.nudge());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') session.nudge(true);
  });
  session.start();
  render(<App config={config} store={store} session={session} notificationIntent={notificationIntent}
    onNotificationSettled={(needsSignIn) => { explicitSignIn = needsSignIn; }} />, document.getElementById('app')!);
}

void main();
