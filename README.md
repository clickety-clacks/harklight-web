# Harklight web client

Harklight's attention-based UI in the browser: read and answer your messages,
with the message list, an open message, answering (choices, grouped questions, your own reply, Seen and No comment), chat with
files, message search, live updates, settings and sign out. It works in light and dark, at
desktop, tablet and phone widths.

The client is a static site (Preact and TypeScript, built with Vite). It is
served from the hosted Harklight origin and talks to Harklight Server through
client API v2 (protocol 0.2) on the same origin (`fetch` reads and writes, and one
`EventSource` change feed), using the browser sign-in cookie.
It holds no credentials of its own.

With the `inlineFiles` flag on and a Server that offers it, a Markdown image or
link to `attachment:N` that is a paragraph of its own shows that revision's or Chat
entry's Nth file in that place: supported pictures are drawn, other files are
download cards. The chat composer's Place button adds one for a picked file. The browser reads
the message revision's own files for placement and keeps inherited files
available in the ordinary file list.

If the Server refuses a Chat attachment because storage is full, the failed
send keeps its text and files for retry. The billing link appears when the
Server supplies it for someone who can manage the Hosted subscription.

When an agent shows a URL through Harklight Focus, the focused browser tab opens
it in a new tab. If the browser blocks the pop-up, Harklight displays a link you
can click to open it.

When there are no progress bars, the Inbox shows a quiet "No progress bars"
entry. Opening it shows what a progress bar looks like, explains it, and offers
the prompt to ask an agent for one, with a Copy button. The first real bar takes
its place.

A Progress item's own page shows one interactive bar with the selected report's
note under it and the plan's steps on the same scale; see
[docs/progress-detail.md](docs/progress-detail.md).

## Develop

```sh
npm ci
npm run dev        # http://127.0.0.1:5173/inbox against a local fake Server
npm test           # unit tests, including the v2 session against the fake
npm run build      # static files in dist/
npm run test:e2e   # browser tests against the built site and the fake
```

`dev/fake-server.mjs` is a stand-in for Harklight Server's client API v2, with
sample messages. It follows the API's field contract closely enough to develop
and test against; it is not a Server.

`e2e/run` drives the same client against a real Harklight Server and
`harklight-agent`; see [e2e/README.md](e2e/README.md). `npm run test:e2e` runs
only the cases that stay on the fake (`tests/fake/`).

## Configuration

Every address is a path on the origin the page is served from. A deployment
serves `/app/config.json` to override any of them and to turn feature flags
on; see `docs/deploy.md`. Nothing in the build names a host.

## License

MIT
