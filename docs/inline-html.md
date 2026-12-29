# Inline message HTML

When `Item.message.html` is a nonblank string, the message
view renders it instead of the Markdown body. The title and file list stay
visible. Inbox previews, search and notifications keep using title/body. No
capability flag is required. Without HTML, or with an empty or whitespace-only string, body rendering is unchanged. Ordinary,
shared, request, FYI and progress messages use the same renderer; Chat replies
do not render HTML.

The bundle ships `/app/inline-frame.html`, loaded in an iframe with `sandbox="allow-scripts"` and no
`allow-same-origin`. Its opaque origin isolates the parent DOM, cookies and
storage. The parent passes HTML to the frame by `postMessage`; the frame accepts content only
from its parent on the app origin. A meta CSP placed before the message permits inline CSS and JavaScript,
inline evaluation and embedded data/blob media, while blocking external
resources, fetches, frames, form submission and base URL changes. Frame
self-navigation (JavaScript location changes, links and meta refresh) remains
possible: CSP cannot block it. Navigation can replace the widget with another
page. Parent DOM/cookie isolation and restrictions on popups and top navigation
remain in place. No link interception is attempted. Content is
self-contained; it is not sanitized or truncated.

A small injected script reports content height using `postMessage`. The parent
accepts height messages only from that iframe. Content resizes automatically
between 32 and 800 pixels; taller content scrolls within the frame. Default text,
controls and transparent background follow the system light/dark appearance.
Sender styles can supply their own appearance.

The current Web client has no per-revision content view: it hides revision Chat
events and fetches revision resources only for file manifests. The latest item
renders its own HTML after updates. A future revision content view should pass
that revision’s `message.html` to the same isolated renderer, never the latest
item’s HTML.

Self-hosted Servers must serve `/app/inline-frame.html` with the document’s own
CSP (matching its meta policy) and allow `frame-src 'self'` in the app page CSP.
The app’s `script-src 'self'` stays unchanged. A `srcdoc` frame would inherit
that policy and block inline widgets. Hosted deployments without a frame response
CSP use the frame’s meta policy.

The frame's response and meta policy are:

```text
default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'
```
