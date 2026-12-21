# Deploying the web client

## What is deployed

Every green push to `main`, and every release tag `vMAJOR.MINOR.PATCH`,
produces a CI artifact named
`harklight-web-<commit>`: `harklight-web-<commit>.tar.gz` (the contents of
`dist/`) and its `.sha256`. The site is static. The tarball holds:

- `index.html`
- `assets/` (hashed file names; safe to cache for a long time), including the
  web app manifest (`manifest-<hash>.webmanifest`, served as
  `application/manifest+json`) and its icons, so the app can be added to a
  phone's Home Screen
- `push-worker.js` (notification worker)

## Where it goes

Everything belongs under `/app/` on the hosted origin, in a directory the web
client's deploy owns alone. Nothing else is written there, and the web client
deploy writes nowhere else:

| Path on the origin | Serves |
|---|---|
| `/app/index.html`, `/app/assets/*` | the unpacked tarball |
| `/app/push-worker.js` | the unpacked worker as JavaScript with `Cache-Control: no-cache` and scope `/app/` |
| `/app/config.json` | deployment configuration (below); not in the tarball |
| `/inbox`, `/settings` | `/app/index.html` |

`index.html` and `config.json` should not be cached (`Cache-Control:
no-cache`); `assets/*` can be cached as immutable.

A deploy unpacks the tarball into a new directory and switches `/app/` to it,
keeping `config.json`. Other deploys of the same origin must leave `/app/`
alone (for example, exclude it from any `rsync --delete`).

## Server paths the page uses

These go to Harklight Server, same origin, with the browser sign-in cookie. A
signed-out browser must get `401` JSON on `/v2`, never a redirect. The origin
must serve `/v2` over HTTP/2, so one feed per open tab never runs into the
browser's per-origin connection limit, and any proxy on the feed path must not
buffer or compress `text/event-stream` and must keep a read timeout above the
feed's 25 s heartbeat.

| Path | Use |
|---|---|
| `GET /v2/inbox`, `GET /v2/items/<id>`, `GET /v2/items/<id>/entries` | inbox and conversation reads |
| `GET /v2/search?q=<text>` | search messages in the selected account, including answered messages. Continue with the same query and `page=<next_page>` when returned |
| `GET /v2/changes?after=<rev>` | the change feed: one `EventSource` (`text/event-stream`), and the JSON batch form after a feed fails |
| `GET /v2/me` | file limits and the published answer-screen limits |
| `POST /v2/items/<id>/seen`, `/answer`, `/replies`; `PUT /v2/items/<id>/read-position` | the person's actions, each with an `Idempotency-Key` |
| `POST /v2/files` | one raw file body with its `Content-Type`, `Content-Length` and `Content-Disposition: attachment; filename*=UTF-8''<name>` |
| `GET /v2/files/<file id>` | file download |
| `GET`, `PUT`, `DELETE /v2/browser-push/subscription` | question notification subscription for the current browser session, when enabled |
| `GET /v2/browser-push/intents/<id>` | find a still-actionable question for the signed-in recipient before the ordinary item read |
| `POST /sign-out` | sign-out form (`confirm=sign_out`) |
| `GET /api/profile` | the account's display name, `{"display_name": ...}` (`accountInfoPath`) |
| `GET /account/web-settings.json` | hosted only: `{"admin_url": "/account/..." or null}` (`webSettingsPath`); a path under `/account/` shows an Admin button in the Settings header, anything else (null, 401, an error) shows nothing |
| `GET /v2/browser-accounts` | only with `severalAccounts`: the accounts signed in in this browser, `{"accounts":[{"person_id","display_name","signed_in_as","waiting"}]}`. Reading it also keeps the newest sign-in under its own account |

Pages it links to: `/connections`, `/devices` (when a sign-in ends), `/components`, the hosted account page.

The Search button in the message list opens a field for the Server's
case-sensitive text search. Open a result to read the message and its history,
and return to Search to see the same results. Web search requires a Server
that admits browser sessions to `GET /v2/search`.

For browser push, the proxy passes `Harklight-Push-Session` with PUT and
DELETE. The client sends the opaque `session_guard` from the subscription
response so the Server can identify a change of browser session before writing.

### Several accounts

With `severalAccounts` on, each tab shows one account, named by `?account=<person id>`
in its address. Every request names it too: the `Harklight-Account` header, or
`?account=` on the live feed, file links, `/sign-out` and the pages the site links
to. The answer for an account that is not signed in is `401`, never another
account's. The proxy passes the header to the Server. Hosted returns a sign-in to
`/inbox?account=<person id>`, and a notification carries `person_id`. A site with
the flag off names no account and ignores the one in the address.

`waiting` is the account's `counts.unseen`: open messages, other than Progress,
whose current version the person has not seen. The iPhone app shows the same number.

## `config.json`

A JSON object; every key is optional and falls back to the default in
`src/config.ts`. Values are paths on the same origin (or the account page URL).
An empty `accountUrl`, `devicesPath`, `componentsPath` or `signOutPath` hides
the control that leads there.

| Key | Default |
|---|---|
| `apiPath` | `/v2` (Harklight client API v2) |
| `signOutPath` | `/sign-out` |
| `sessionEndedPath` | `/devices` (a Server page that sends a signed-out browser to hosted sign-in) |
| `addAccountPath` | `/account/sign-in?add=1`: hosted sign-in that keeps the accounts already signed in, used only with `severalAccounts` |
| `accountUrl` | `/account/` |
| `billingUrl` | `/account/billing`; `null`, empty or an empty `accountUrl` hides the Plan and billing row |
| `componentsPath` | `/components`. Set to `/connect-agent` for the integrated setup route. |
| `connectAgentContentPath` | Empty. Set to the same-origin authenticated setup data endpoint when enabling `/connect-agent`. |
| `devicesPath` | `/connections` |
| `accountInfoPath` | `/api/profile` |
| `webSettingsPath` | `/account/web-settings.json`; `null`, empty or an empty `accountUrl` skips it (a self-hosted Server has no hosted account) |
| `flags.webClient` | `false`: customers see a short "Web messaging is coming soon" note linking to `devicesPath`, and the page opens no connection |
| `flags.answerForms` | `false`: custom answer forms (attention-client.ui/1) offer the plain Reply and No comment, and say the custom screen is not shown |
| `flags.attachments` | `false`: no attach control; files show name and size only |
| `flags.fyiInbox` | `true`: FYIs are grouped into an Inbox summary and a full list; `false` lists them as ordinary messages |
| `flags.browserPush` | `false`: question notifications require deployment opt-in, Server support, and the person's explicit browser opt-in |
| `flags.severalAccounts` | `false`: one account. `true` needs the Server's and Hosted's parts live; never on a self-hosted site |

A tester can preview the web client, custom forms, attachments and FYI Inbox
by opening `/inbox#preview`. `#preview-off` restores the deployment settings.
Turning it on for customers is the release.

## Unknown content and the API version

A message type, answer format or conversation entry this build does not recognise is shown as "Can't show this message. Please update Harklight." with a button that reloads the page to fetch the current bundle. Title and sender stay visible, and No comment stays available where it was offered.

Every `/v2` request carries `Harklight-Api-Version` (and the live-update URL `?api_version=`), the one constant in `src/v2/version.ts`. Without it the Server speaks the baseline `2026-12-09`.

This build declares `2026-12-11`, the grouped-questions version: it tells the Server this browser can show and answer a request that asks several questions at once. A Server refuses grouped requests to a person while any browser or device they used recently declares an earlier version, and gives such a browser answered grouped items without each question's answer.
