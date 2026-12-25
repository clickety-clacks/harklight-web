# Web threads

Opening an Inbox message with an explicit thread shows the thread beside its
message on wide screens. The Inbox control restores the existing list and its
scroll position while leaving the message open. Narrow screens open the message
first; Back visits Thread, then Inbox. Standalone messages return directly to
Inbox. Detail arrows follow the thread's order while the thread is open.

Membership uses the current signed-in account's message store, exact sender and
explicit `Item.thread`. It includes acknowledged and answered messages and
threads with one known message. The view reads remaining `/v2/inbox` pages through
the existing session API, which includes visible settled items. It retains the
Server's permissions and account switching behavior.

Thread members sort newest first by original stored send time, independently of
Inbox rank and request grouping. The optional `Item.ask` string is preserved
verbatim. Only adjacent equal strings share a request heading. A missing field
leaves the message visible in order without a heading; older Servers remain
compatible. Inbox sorting, sections and individual message rows are unchanged.

In Replied, a thread with at least two messages and every member answered or
acknowledged gets one row with its newest message and a count. Its FYIs are
included in the thread instead of the separate Acknowledged FYIs summary.
Opening the row shows the same timeline and all of its members. Narrow screens
show the timeline first. Back returns to Replied.

`tests/fake/thread.spec.ts` covers wide/narrow light/dark presentation, paged
history, repeated separated asks, absent asks, selection, browser and page Back,
Inbox restoration, standalone messages, sender separation and account switching.
It writes synthetic screenshots to the Playwright output directory. Run the
repository checks with `npm run build`, `npm test`, and `npm run test:e2e`.
`tests/fake/done-threads.spec.ts` covers gathering answered and acknowledged
messages, opening each from Replied, and preserving open and standalone rows.

Thread members share Inbox typography, sender and posting-time bylines, type
marks and noninteractive message previews. The timeline uses muted type tints
and the selected member uses the theme accent fill and contrasting text. The
connector runs through the 4 CSS px gaps within an ask and the 18 CSS px breaks
before the next ask. The Inbox control stays visible while scrolling. Back restores keyboard focus to the
selected member, and deep selections scroll into the thread viewport without
changing Inbox position. Thread selection is retained in browser history across
reload and Forward/Back. Layout changes retain the detail and Chat return path.

Live arrivals preserve the reader's manual thread scroll and keyboard focus.
Selection restoration runs when navigating or when an initially paged selection
becomes available. Inbox keeps the same mounted list across layout changes;
thread scrolling and responsive Chat history do not replace its saved position.
A live prepend preserves the existing focused member element, including inside
an adjacent-ask group, so Enter still opens that member rather than the selection.

## FYIs from one thread in the FYI list

In the FYI list, FYIs with the same sender and explicit `Item.thread` share one
card, newest first, separated by hairlines; the type icon sits on a badge in the
row's tint. An FYI with no other FYI from its thread in the list stays on its
own, as before. The first FYI in a card shows the sender's avatar, name and
"via"; a later FYI whose displayed sender header (name and via) matches the one
above it shows only its time, right-aligned, and a different header is shown
again. No thread name or ID is shown. Each FYI keeps its own open,
Seen and Acknowledge controls; acknowledging one removes only that FYI.

A lone FYI counts as a group of one. Posted orders groups by their newest FYI.
Priority orders them by their highest-ranked FYI not yet seen (level, then the
Server's score), then by their newest FYI; groups with every FYI seen come last.
`tests/fake/fyi-threads.spec.ts` covers grouping, both orders, opening and
acknowledging single FYIs in a group, light and dark, at phone and desktop width.
