# Deploying the web client

## What is deployed

Every green push to `main`, and every release tag `vMAJOR.MINOR.PATCH`,
produces a CI artifact named
`harklight-web-<commit>`: `harklight-web-<commit>.tar.gz` (the contents of
`dist/`) and its `.sha256`. The site is static. The tarball holds:

- `index.html`
- `inline-frame.html` (sandboxed inline message HTML document; see [Inline message HTML](inline-html.md))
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
| `/app/inline-frame.html` | the unpacked inline HTML frame, with its dedicated CSP on self-hosted Servers |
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
| `GET /v2/browser-accounts` | Hosted only: the accounts signed in in this browser, `{"accounts":[{"person_id","display_name","signed_in_as","waiting"}]}`. Reading it also keeps the newest sign-in under its own account |

Pages it links to: `/connections`, `/devices` (when a sign-in ends), `/components`, the hosted account page.

The Search button in the message list opens a field for the Server's
case-sensitive text search. Open a result to read the message and its history,
and return to Search to see the same results. Web search requires a Server
that admits browser sessions to `GET /v2/search`.

For browser push, the proxy passes `Harklight-Push-Session` with PUT and
DELETE. The client sends the opaque `session_guard` from the subscription
response so the Server can identify a change of browser session before writing.

### Several accounts

On Hosted, each tab shows one account, named by `?account=<person id>`
in its address. Every request names it too: the `Harklight-Account` header, or
`?account=` on the live feed, file links, `/sign-out` and the pages the site links
to. The answer for an account that is not signed in is `401`, never another
account's. The proxy passes the header to the Server. Hosted returns a sign-in to
`/inbox?account=<person id>`, and a notification carries `person_id`. Hosted discovery returns an empty list
when nobody is signed in. Standalone and older Servers that lack discovery
use the existing single-account session and sign-in paths for unnamed URLs.
These Servers return the v2 `not_found` response, or on older releases an
authentication or account-pause refusal before routing. A named URL requires
successful discovery. Temporary failures show the connection retry screen.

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
| `addAccountPath` | `/account/sign-in?add=1`: hosted sign-in that keeps the accounts already signed in, used on Hosted |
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

A tester can preview the web client, custom forms, attachments and FYI Inbox
by opening `/inbox#preview`. `#preview-off` restores the deployment settings.
Turning it on for customers is the release.

### Removing the old account flag from a Hosted deployment

Save the previous Web archive and its matching deployed `config.json`.
Install the new Web archive with the existing config first. The new Web build
ignores the obsolete `flags.severalAccounts` key. Verify the Hosted account
flows, then remove only that key from the deployed config. If rolling back,
restore the saved Web archive and config as a pair so the previous build still
receives the flag setting it expects.

## Unknown content and the API version

A message type, answer format or conversation entry this build does not recognise is shown as "Can't show this message. Please update Harklight." with a button that reloads the page to fetch the current bundle. Title and sender stay visible, and No comment stays available where it was offered.

Every `/v2` request carries `Harklight-Api-Version` (and the live-update URL `?api_version=`), the one constant in `src/v2/version.ts`. Without it the Server speaks the baseline `2026-12-09`.

This build declares `2026-12-23`. That version asks the Server to send an agent's Show of a thread as a `thread` Show, which opens the item's thread at the item; a browser on an earlier version receives the same Show as a message Show. It includes `2026-12-11`, the grouped-questions version, which tells the Server this browser can show and answer a request that asks several questions at once. A Server refuses grouped requests to a person while any browser or device they used recently declares an earlier version, and gives such a browser answered grouped items without each question's answer.

### Customer reference check (Check A)

CI runs `python3 scripts/check_customer_references.py <archive.tar.gz>
--source-commit <commit> --output <receipt.json>` on the exact packaged archive.
The same artifact contains the digest-bound `.check-a.json` receipt. CI records
findings without failing the job; release consumers enforce the check. Consumers
run again with `--origin https://<consumer-host>` before shipping. Without an
origin, runtime routes remain unresolved and the receipt fails.

The inventory is every regular archive file: UTF-8 text is read, binary files
are listed with SHA-256. Source-map `sourcesContent` is decoded and read too.
Record identifiers are scanned after JS/JSON string-escape decoding, too.
Private host names are matched case-insensitively against a hashed inventory of
whole alphabetic tokens, including decoded source-map content; findings preserve
the file and exact matched quotation.
Literal HTTP(S) and WS(S) URLs, bare private/loopback/CGNAT IPv4 addresses and
tailnet names are checked in all text. Bare IPv6 unique-local, link-local and loopback addresses are scanned too.
Bare documented IPv4 example ranges
and placeholder tokens are exempt. A URL's concrete host is checked even if
its path has placeholders; only an entirely placeholder host is exempt. Partial templates retain checks
on concrete host parts. A concrete HTTP(S) host with a templated path gets an
anonymous GET of the prefix through the last complete path segment before the
first placeholder. A missing prefix (404/410) or external sign-in redirect is a
finding; other responses are recorded as prefix evidence, without verifying the
templated segments. Public WS(S)
hosts are recorded with DNS evidence without fetching a WebSocket endpoint. The checker
extracts HTML/SVG src, href, poster, action, data and srcset; manifest src,
start_url, scope, id and url; CSS url() and quoted @import; JS quoted asset/chunk
filenames, sourceMappingURL, and absolute route strings (including service-worker
precache strings). Decoded source-map sources contribute absolute route strings,
not source-only module imports. It does not execute JavaScript or invent values
for computed expressions. Placeholder literals are recorded as runtime evidence.
Local files resolve relative to their archive directory or the `/app/` base.
Non-file absolute paths require an anonymous GET against the consumer origin.

Each concrete HTTP(S) URL without placeholders gets an anonymous GET with no cookies, credentials or
proxy configuration. Private addresses/names, missing routes and failed connections are findings.
For origin-relative product routes, a 401 or same-origin sign-in redirect is
compared with a random nonexistent sibling under the same prefix. When both
have the same authentication response, the reference goes in
`unverified_product_routes` with both probes, without a resolved claim or a
finding. Only a control returning 404 or 410 permits a resolved claim; errors, rate
limits and other responses leave the route unverified. Check A cannot
prove anonymous existence of routes behind the product's own sign-in.
External sign-in redirects remain findings. A root-route 404 tries the consumer
config's `apiPath` (default `/v2`) only for fragments mechanically identified
as literal arguments to `call(this.api, ...)`, including the static prefix of a
template argument in the same shipped source. Arbitrary root paths never get
an API-base retry.
A 403 with `cf-mitigated: challenge` is recorded as an automated-client challenge
on a public page; other 403 responses remain findings. XML namespace identifiers and reserved example domains
are recorded as runtime references without fetching. The receipt includes the
archive hash, source commit, allowlist hash, inventory, findings and GET evidence.
Only the product owner may add exact `{file, quote, reason}` accepted passages
to `packaging/customer-boundary-allowlist.json`; it starts empty.
