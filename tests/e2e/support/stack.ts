// The real stack the suite runs against: a Harklight Server started by the
// shared stack fixture, described by its stack.json. Every address, identity
// and credential comes from that file, and the stack changes only through the
// fixture's verbs. Each test gets its own person, so it starts with an empty
// inbox, and acts on it with the real harklight-agent.

import { test as base, expect, type Browser, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run the suite with e2e/run (see e2e/README.md)`);
  return value;
}

const SERVER = process.env.HARKLIGHT_E2E_SERVER ?? 'main';

interface Identity {
  agent: string | null;
  env: Record<string, string>;
}
interface StackFile {
  root: string;
  /** Present on a Hosted stack. */
  hosted?: { site_url: string; mail_url: string };
  servers: Record<string, { version: string; web_url: string; state_dir: string; settings?: Record<string, string>; people: Record<string, { identities: Record<string, Identity> }> }>;
}

export const readStack = (): StackFile => JSON.parse(readFileSync(setting('HARKLIGHT_E2E_STACK'), 'utf8'));
/** Where the browser goes: the Hosted site when the stack has one, else the Server. */
export const webOrigin = () => new URL(readStack().hosted?.site_url ?? readStack().servers[SERVER].web_url).origin;

/** Run one fixture verb. */
async function stack(verb: string, ...args: string[]): Promise<string> {
  const flags = ['--root', readStack().root, '--server', SERVER];
  const { stdout } = await exec(setting('HARKLIGHT_E2E_STACK_TOOL'), [verb, ...flags, ...args], { maxBuffer: 1 << 24 });
  return stdout;
}

/** The fixture's start waits for the device ports; wait for the Web door too. */
async function webListening(): Promise<void> {
  const { hostname, port } = new URL(webOrigin());
  await expect
    .poll(() => new Promise<boolean>((done) => {
      const socket = connect(Number(port), hostname, () => { socket.destroy(); done(true); });
      socket.on('error', () => done(false));
    }), { timeout: 60_000 })
    .toBe(true);
}

/** Run an existing disposable stack with extra Server settings for one journey. */
export async function withServerEnvironment(env: Record<string, string>, run: () => Promise<void>) {
  const tool = setting('HARKLIGHT_E2E_STACK_TOOL');
  const flags = ['--root', readStack().root, '--server', SERVER];
  await stack('stop');
  try {
    await exec(tool, ['start', ...flags], { env: { ...process.env, ...env } });
    await webListening();
    await run();
  } finally {
    await stack('stop');
    await stack('start');
  }
}

export interface Sent {
  itemId: string;
  session: string;
  messageId: string;
  title: string;
  /** The connection that sent it; only it reads the message back. */
  by: Client;
}

export interface Message {
  title: string;
  body?: string;
  /** The friendly sender name the person sees. */
  from?: string;
  type?: 'fyi' | 'request' | 'progress';
  kind?: 'blocker' | 'success';
  importance?: string;
  /** Choices with their ids; the Server adds Other. */
  choices?: { id: string; label: string }[];
  /** A written reply is accepted. */
  reply?: boolean;
  defaultChoice?: string;
  /** An attention-client.ui/1 answer document. */
  answerUi?: unknown;
  /** Several questions in one request; the Server adds Other to each. */
  choiceGroups?: { id: string; question: string; choices: { id: string; label: string }[] }[];
  /** Messages of one thread from one sender draw together. */
  thread?: string;
  /** Percent and stage of a Progress message. */
  progress?: { percent: number; stage: string };
  files?: { name: string; bytes: Buffer }[];
  /** Self-contained HTML the person sees in place of the body (features.message_html). */
  html?: string;
}

/** One enrolled identity driven through the real harklight-agent. */
export class Client {
  constructor(private bin: string, private env: Record<string, string>, private scratch: string) {}

  /** Run a command and return the JSON lines it printed. */
  async lines(...args: string[]): Promise<any[]> {
    const { stdout } = await exec(this.bin, args, { env: { ...process.env, ...this.env }, maxBuffer: 1 << 24 });
    return stdout.split('\n').filter((l) => l.startsWith('{') || l.startsWith('[')).map((l) => JSON.parse(l));
  }

  private async json(...args: string[]): Promise<any> {
    return (await this.lines(...args)).at(-1);
  }

  private file(name: string, bytes: Buffer | string): string {
    const dir = mkdtempSync(join(this.scratch, 'f-'));
    const path = join(dir, name);
    writeFileSync(path, bytes);
    return path;
  }

  private fileArgs(files: Message['files'] = []): string[] {
    return files.flatMap((f) => ['--file', this.file(f.name, f.bytes)]);
  }

  async send(m: Message): Promise<Sent> {
    const from = m.from ?? 'Test agent';
    const args = ['send', '--session', 'new', '--sender-id', `app:e2e/${from.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      '--display-name', from, '--type', m.type ?? 'request', '--title', m.title];
    if (m.body) args.push('--body', m.body);
    if (m.html !== undefined) args.push('--html', m.html);
    if (m.kind) args.push('--kind', m.kind);
    if (m.importance) args.push('--importance', m.importance);
    if (m.thread) args.push('--thread', m.thread);
    if (m.choices) args.push('--choices-json', this.file('choices.json', JSON.stringify(m.choices)));
    if (m.reply) args.push('--reply');
    if (m.defaultChoice) args.push('--default', m.defaultChoice, '--default-at', new Date(Date.now() + 6 * 3_600_000).toISOString());
    if (m.progress) args.push('--progress', String(m.progress.percent), '--progress-stage', m.progress.stage);
    if (m.answerUi) args.push('--answer-ui', this.file('answer-ui.json', JSON.stringify(m.answerUi)));
    if (m.choiceGroups) args.push('--choice-groups-json', this.file('choice-groups.json', JSON.stringify(m.choiceGroups)));
    const out = await this.json(...args, ...this.fileArgs(m.files));
    return { itemId: out.item_id, session: out.session_handle, messageId: out.request_id, title: m.title, by: this };
  }

  /** The agent's own Chat reply on a message it sent, optionally to one of the person's messages. */
  async reply(sent: Sent, text: string, options: { files?: Message['files']; to?: string } = {}): Promise<void> {
    const args = ['reply', '--item-id', sent.itemId, '--body', text];
    if (options.to) args.push('--in-reply-to', (await this.entries(sent)).find((e) => e.text === options.to).entry_id);
    await this.json(...args, ...this.fileArgs(options.files));
  }

  /** Update a Progress message in place. */
  async progress(sent: Sent, percent: number, stage: string): Promise<void> {
    await this.json('progress', '--session', sent.session, '--request', sent.messageId, '--percent', String(percent), '--stage', stage);
  }

  /** Revise the body of a message at its current revision. */
  async revise(sent: Sent, body: string): Promise<void> {
    const { revision } = await this.message(sent);
    await this.json('revise', '--item-id', sent.itemId, '--base-revision', String(revision), '--title', sent.title, '--body', body);
  }

  /** End a message as its sender. */
  async lifecycle(sent: Sent, action: 'answered' | 'cleared' | 'expired'): Promise<void> {
    await this.json('lifecycle', '--item-id', sent.itemId, '--action', action);
  }

  /** The message as its sender reads it from the Server. */
  async message(sent: Sent): Promise<any> {
    return (await this.json('message-get', '--item-id', sent.itemId)).message;
  }

  /** The message's Chat entries as its sender reads them, oldest first. */
  async entries(sent: Sent): Promise<any[]> {
    return (await this.json('message-entries', '--item-id', sent.itemId)).entries;
  }

  /** Take the session's waiting work, which marks it delivered to the agent. */
  async take(sent: Sent): Promise<any[]> {
    return this.lines('read', '--session', sent.session);
  }

  /** Report that the person's Chat message reached the agent, or why it did not. */
  async receipt(sent: Sent, text: string, outcome: { notHanded?: string; reroutedTo?: string } = {}): Promise<void> {
    const entry = (await this.entries(sent)).find((e) => e.text === text);
    const args = ['receipt', '--item-id', sent.itemId, '--entry-id', entry.entry_id];
    if (outcome.notHanded) args.push('--not-handed', outcome.notHanded);
    if (outcome.reroutedTo) args.push('--rerouted', '--agent', outcome.reroutedTo);
    await this.json(...args);
  }

  async retract(sent: Sent): Promise<void> {
    await this.json('retract', '--item-id', sent.itemId);
  }

  // The person's own commands, for a device identity.

  async answer(sent: Sent, answer: { choice?: string; comment?: string } = {}): Promise<void> {
    const args = ['answer', '--item-id', sent.itemId, '--request-revision', '1'];
    if (answer.choice) args.push('--choice', answer.choice);
    if (answer.comment) args.push('--comment', answer.comment);
    await this.json(...args);
  }

  async seen(sent: Sent): Promise<void> {
    await this.json('seen', '--item-id', sent.itemId);
  }

  async chat(sent: Sent, text: string): Promise<void> {
    await this.json('person-reply', '--item-id', sent.itemId, '--text', text);
  }

  /** The person's inbox as another of their devices reads it. */
  async inbox(): Promise<any> {
    return this.json('inbox');
  }
}

/** One test's person: their agents, their other device and their browser. */
export class World {
  private identities = 0;
  private clients = new Map<string, Promise<Client>>();

  private constructor(readonly person: string, private scratch: string) {}

  static async create(scratch: string): Promise<World> {
    const person = `web-${randomBytes(5).toString('hex')}`;
    await stack('enroll', 'person', person);
    await webListening();
    return new World(person, scratch);
  }

  private client(kind: 'agent' | 'device', label: string): Promise<Client> {
    const key = `${kind}:${label}`;
    let client = this.clients.get(key);
    if (!client) {
      const name = `${this.person}-${++this.identities}`;
      const bin = setting('HARKLIGHT_E2E_AGENT');
      client = stack('enroll', kind, name, '--person', this.person, '--agent', bin, '--label', label).then(() => {
        const identity = readStack().servers[SERVER].people[this.person].identities[name];
        return new Client(bin, identity.env, this.scratch);
      });
      this.clients.set(key, client);
    }
    return client;
  }

  /** An agent connection; the person sees its label after "via". */
  agent(label = 'Office laptop'): Promise<Client> {
    return this.client('agent', label);
  }

  /** Another of the person's devices. */
  device(label = 'Phone'): Promise<Client> {
    return this.client('device', label);
  }

  /** A one-use browser sign-in link, as the Server's owner issues it. */
  async signInLink(): Promise<string> {
    const dir = mkdtempSync(join(this.scratch, 'link-'));
    const out = join(dir, 'link');
    await stack('owner', '--person', this.person, 'browser-sign-in', '--output', out);
    return readFileSync(out, 'utf8').trim();
  }

  /**
   * A one-time sign-in code, as the owner issues it on a Server with durable sign-in (S1).
   * Null when the Server issues none (no S1, or an older release); those Servers take the link.
   */
  async signInCode(): Promise<string | null> {
    // Read from the Server's own output, which every fixture release passes through.
    const printed = await stack('owner', '--person', this.person, 'sign-in-code').catch(() => '');
    return /One-time code: (\S+)/.exec(printed)?.[1] ?? null;
  }

  /** Signs the browser in the way the Server offers: the one-time code with S1, else the one-use link. */
  async signIn(page: Page): Promise<void> {
    const code = await this.signInCode();
    if (code) {
      await page.goto('/sign-in?method=code');
      await page.getByLabel('One-time code').fill(code);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    } else {
      await page.goto(await this.signInLink());
    }
    await expect(page).toHaveURL(/\/inbox$/);
  }

  /** Establish a claimed Server without replacing this test person's session. */
  async signInServerOwner(browser: Browser): Promise<void> {
    const context = await browser.newContext({ baseURL: webOrigin(), ignoreHTTPSErrors: true });
    try {
      await new World('owner', this.scratch).signIn(await context.newPage());
    } finally {
      await context.close();
    }
  }
}

export const test = base.extend<{ world: World }>({
  world: async ({}, use) => {
    const scratch = mkdtempSync(join(tmpdir(), 'harklight-web-e2e-'));
    await use(await World.create(scratch));
    rmSync(scratch, { recursive: true, force: true });
  },
});
export { expect };

export function leaveOutIf(condition: boolean, reason: string) {
  if (condition) test.info().annotations.push({ type: 'inapplicable', description: reason });
  test.skip(condition, reason);
}

export function requireServerRelease(minimumPatch: number, feature: string) {
  const version = readStack().servers[process.env.HARKLIGHT_E2E_SERVER ?? 'main'].version;
  const release = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const [, major, minor, patch] = release?.map(Number) ?? [];
  leaveOutIf(!!release && major === 0 && (minor < 2 || (minor === 2 && patch < minimumPatch)),
    `Server ${version} predates ${feature} (0.2.${minimumPatch}).`);
}
