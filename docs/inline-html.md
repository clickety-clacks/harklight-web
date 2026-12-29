# Inline message HTML

When `Item.message.html` is a string (including an empty string), the message
view renders it instead of the Markdown body. The title and file list stay
visible. Inbox previews, search and notifications keep using title/body. No
capability flag is required. Without HTML, rendering is unchanged. Ordinary,
shared, request, FYI and progress messages use the same renderer; Chat replies
do not render HTML.

The document runs in a `srcdoc` iframe with `sandbox="allow-scripts"` and no
`allow-same-origin`. Its opaque origin isolates the parent DOM, cookies and
storage. A CSP placed before the message permits inline CSS and JavaScript,
inline evaluation and embedded data/blob media, while blocking external
resources, fetches, frames, form submission and base URL changes. Content is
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
