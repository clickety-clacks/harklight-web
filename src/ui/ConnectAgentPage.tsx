import { useEffect, useState } from 'preact/hooks';
import { Icon } from './Icon';

interface SetupLink {
  label: string;
  url: string;
  version?: string | null;
}

interface Setup {
  install_command: string;
  releases_url: string;
  devices_url: string;
  invitation_label: string;
  sender_prefix: string;
  enrollment_mode: 'agent_only' | 'device_and_agent';
  skills: SetupLink[];
  setup_links: SetupLink[];
}

function localPath(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.includes('\\');
}

function setupLink(link: unknown): link is SetupLink {
  const item = link as Partial<SetupLink> | null;
  return typeof item?.label === 'string' && localPath(item.url) &&
    (item.version == null || typeof item.version === 'string');
}

function readSetup(value: unknown): Setup | null {
  const data = value as Partial<Setup> | null;
  if (!data || typeof data.install_command !== 'string' || !data.install_command ||
      typeof data.releases_url !== 'string' || !data.releases_url.startsWith('https://') ||
      !localPath(data.devices_url) || typeof data.invitation_label !== 'string' ||
      typeof data.sender_prefix !== 'string' || !['agent_only', 'device_and_agent'].includes(data.enrollment_mode ?? '') ||
      !Array.isArray(data.skills) || !data.skills.every(setupLink) ||
      !Array.isArray(data.setup_links) || !data.setup_links.every(setupLink)) return null;
  return data as Setup;
}

export function ConnectAgentPage({ contentPath, sessionEndedPath, onReady, onBack }: {
  contentPath: string;
  sessionEndedPath: string;
  onReady: () => void;
  onBack: (event: MouseEvent) => void;
}) {
  const [setup, setSetup] = useState<Setup | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [copyStatus, setCopyStatus] = useState('');
  useEffect(() => {
    const request = new AbortController();
    void fetch(contentPath, { credentials: 'same-origin', cache: 'no-store', signal: request.signal })
      .then(async (response) => {
        if (request.signal.aborted) return;
        if (response.status === 401) {
          location.assign(sessionEndedPath);
          return;
        }
        const next = response.ok ? readSetup(await response.json()) : null;
        if (!request.signal.aborted) setSetup(next);
      })
      .catch(() => { if (!request.signal.aborted) setSetup(null); });
    return () => request.abort();
  }, [contentPath, sessionEndedPath, attempt]);

  useEffect(() => { if (setup) onReady(); }, [setup, onReady]);

  async function copyInstallCommand(command: string) {
    try {
      await navigator.clipboard.writeText(command);
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Select and copy the command above.');
    }
  }

  return (
    <div class="page">
      <header class="page-head">
        <a class="icon-btn" href="/inbox" onClick={onBack} aria-label="Back to inbox"><Icon name="back" /></a>
        <h1 class="page-title">Connect an agent</h1>
      </header>
      <main class="page-main agent-setup">
        {setup === undefined && <p role="status">Loading setup…</p>}
        {setup === null && <div role="alert">
          <p>Agent setup couldn’t load.</p>
          <button type="button" class="btn" onClick={() => { setSetup(undefined); setAttempt(attempt + 1); }}>Try again</button>
        </div>}
        {setup && <>
          <section class="group">
            <h2 class="group-title">Install Harklight Agent</h2>
            <pre><code>{setup.install_command}</code></pre>
            <button class="btn btn--bordered" type="button" onClick={() => void copyInstallCommand(setup.install_command)}>Copy install command</button>
            <span role="status">{copyStatus}</span>
            <p><a href={setup.releases_url}>Prebuilt releases</a></p>
          </section>
          <section class="group">
            <h2 class="group-title">Connect your agent</h2>
            <ol>
              <li>Open Devices and choose <strong>{setup.invitation_label}</strong>.</li>
              <li>Follow the instructions shown with the invitation to connect your agent.</li>
              <li>Return to Devices and approve the matching request. Agent sender IDs begin with <code>{setup.sender_prefix}</code>.</li>
            </ol>
            <a class="btn" href={setup.devices_url}>Open Devices</a>
          </section>
          {(setup.skills.length > 0 || setup.setup_links.length > 0) && <section class="group">
            <h2 class="group-title">Agent guides</h2>
            <ul>{[...setup.skills, ...setup.setup_links].map((link) =>
              <li key={link.url}><a href={link.url}>{link.label}</a>{link.version && ` · ${link.version}`}</li>)}</ul>
          </section>}
        </>}
      </main>
    </div>
  );
}
