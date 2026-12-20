// Several Hosted accounts in one browser, for the fake Server: which session a
// request presents, the account list, sign-in and sign-out, and one
// notification registration per person and address. Off until a test turns it
// on; then requests need a session cookie. It is not a server implementation.

import { randomUUID } from 'node:crypto';
import { itemIdOf } from './fake-v2.mjs';

/** The newest sign-in, and the cookie each account is kept under once the list is read. */
const NEWEST = 'harklight';
const own = (person) => `harklight-a-${person}`;

const cookiesOf = (req) => new Map((req.headers.cookie ?? '').split(/;\s*/).filter(Boolean).map((c) => {
  const at = c.indexOf('=');
  return [c.slice(0, at), c.slice(at + 1)];
}));
const set = (name, value) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax`;
const clear = (name) => `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;

function json(res, status, body, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString();
}

/** What Counts.unseen says: open, not Progress, and not seen at this revision. */
const waitingIn = (w) => [...w.messages.values()]
  .filter((m) => !m.terminal && !('progress' in m.payload) && m.viewedRevision !== m.revision).length;

export class FakeAccounts {
  /** person id -> { world, signedInAs } */
  people = new Map();
  sessions = new Map(); // token -> person id
  pushes = []; // { person, endpoint, token }
  intents = new Map(); // intent id -> { person, item_id }
  /** Every request that named an account, or should have: for tests. */
  requests = [];

  addPerson(id, world, signedInAs) {
    this.people.set(id, { world, signedInAs });
  }

  endSession(token) {
    this.sessions.delete(token);
    this.pushes = this.pushes.filter((p) => p.token !== token);
  }

  /** The session a request is answered as: the account it names, or the newest sign-in. Never another. */
  session(req, url) {
    const cookies = cookiesOf(req);
    const named = req.headers['harklight-account'] ?? url.searchParams.get('account');
    const live = (token, person) => (token && this.sessions.has(token) && (!person || this.sessions.get(token) === person) ? token : null);
    const token = named ? live(cookies.get(own(named)), named) ?? live(cookies.get(NEWEST), named) : live(cookies.get(NEWEST));
    return token ? { token, person: this.sessions.get(token) } : null;
  }

  /** Serve what is about accounts; true when the request was answered. */
  async serve(req, res, url) {
    const p = url.pathname;
    const cookies = cookiesOf(req);
    if (p === '/v2/browser-accounts') {
      const setCookie = [];
      const newest = cookies.get(NEWEST);
      const person = this.sessions.get(newest);
      if (person && cookies.get(own(person)) !== newest) {
        // Signed in again: the session it replaces ends, and its registration moves over.
        const before = cookies.get(own(person));
        for (const push of this.pushes) if (push.token === before) push.token = newest;
        if (before) this.sessions.delete(before);
        cookies.set(own(person), newest);
        setCookie.push(set(own(person), newest));
      }
      const accounts = [...this.sessions].filter(([token, id]) => cookies.get(own(id)) === token).map(([, id]) => {
        const { world, signedInAs } = this.people.get(id);
        return { person_id: id, display_name: world.displayName, signed_in_as: signedInAs, waiting: waitingIn(world) };
      });
      json(res, 200, { accounts }, setCookie.length ? { 'set-cookie': setCookie } : {});
      return true;
    }
    if (p === '/account/sign-in' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><title>Sign in</title><form method="post" action="/account/sign-in">${
        [...this.people.keys()].map((id) => `<button name="person" value="${id}">Sign in as ${id}</button>`).join('')}</form>`);
      return true;
    }
    if (p === '/account/sign-in') {
      const person = new URLSearchParams(await readBody(req)).get('person');
      const token = randomUUID();
      this.sessions.set(token, person);
      this.people.get(person).world.sessionLive = true;
      res.writeHead(303, { 'set-cookie': set(NEWEST, token), location: `/inbox?account=${person}` });
      res.end();
      return true;
    }
    if (p === '/sign-out') {
      if (await readBody(req) !== 'confirm=sign_out') {
        json(res, 403, { error: 'Sign out refused' });
        return true;
      }
      const session = this.session(req, url);
      const setCookie = [];
      if (session) {
        this.endSession(session.token);
        this.people.get(session.person).world.sessionLive = false;
        for (const name of [NEWEST, own(session.person)]) if (cookies.get(name) === session.token) setCookie.push(clear(name));
      }
      res.writeHead(303, { 'set-cookie': setCookie, location: `/account/sign-out?account=${session?.person ?? ''}` });
      res.end();
      return true;
    }
    if (p === '/account/sign-out') {
      const left = [...cookies.values()].some((token) => this.sessions.has(token));
      res.writeHead(left ? 303 : 200, left ? { location: '/inbox' } : { 'content-type': 'text/html' });
      res.end(left ? '' : '<!doctype html><title>Signed out</title><p>You are signed out</p>');
      return true;
    }
    if (p === '/v2/browser-push/subscription') {
      const session = this.session(req, url);
      if (!session) json(res, 401, { error: 'unauthorized' });
      else await this.push(req, res, session, cookies);
      return true;
    }
    if (p.startsWith('/v2/browser-push/intents/')) {
      const session = this.session(req, url);
      const intent = this.intents.get(decodeURIComponent(p.split('/').pop()));
      if (!session) json(res, 401, { error: 'unauthorized' });
      else if (intent?.person !== session.person) json(res, 404, { error: 'not_found' });
      else json(res, 200, { item_id: intent.item_id });
      return true;
    }
    return false;
  }

  async push(req, res, { token, person }, cookies) {
    const guard = `guard-${token}`;
    const binding = () => ({
      supported: true, public_key: 'AA', session_guard: guard,
      subscription_id: this.pushes.some((p) => p.token === token) ? `push-${token}` : null,
    });
    if (req.method !== 'GET' && req.headers['harklight-push-session'] !== guard) return json(res, 409, { error: 'stale_request' });
    if (req.method === 'PUT') {
      const { endpoint } = JSON.parse(await readBody(req));
      const presented = new Set(cookies.values());
      this.pushes = this.pushes.filter((p) => p.endpoint !== endpoint || (p.person !== person && presented.has(p.token)));
      this.pushes.push({ person, endpoint, token });
    }
    if (req.method === 'DELETE') {
      this.pushes = this.pushes.filter((p) => p.token !== token);
      res.writeHead(204);
      return res.end();
    }
    return json(res, 200, binding());
  }

  /** A notification for a message, by title, as the Server sends it to that person's browsers. */
  notify(person, title) {
    const { world } = this.people.get(person);
    const message = [...world.messages.values()].find((m) => m.payload.title === title);
    const id = randomUUID();
    this.intents.set(id, { person, item_id: itemIdOf(message) });
    return { intent_id: id, person_id: person, title: 'Harklight', body: title };
  }
}
