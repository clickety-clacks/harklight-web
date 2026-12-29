import { InlineHtml } from './InlineHtml';
import { useDateBoundary } from './useDateBoundary';
import { useContext, useEffect, useState } from 'preact/hooks';
import { body, chatTime, isProcessNotice, isProgress, messageType, senderLabel, title, TYPE_ICON } from '../state/message';
import type { HeldMessage, WireFile } from '../state/types';
import { FileRow } from './FileRow';
import { Icon } from './Icon';
import { linkify } from './linkify';
import { Markdown } from './Markdown';
import { InlineFiles, PlacedBody, usePlaced } from './PlacedBody';

export function MessageHeading({ message, timestamp }: {
  message: HeldMessage;
  timestamp: number | null;
}) {
  useDateBoundary();
  const sender = senderLabel(message);
  const heading = (
    <h2 class="msg-title" tabIndex={-1}>
      <Icon name={TYPE_ICON[messageType(message.payload)]} />
      <span>{isProgress(message.payload) ? title(message) : <Markdown text={title(message)} />}</span>
    </h2>
  );
  return (
    <>
      {heading}
      <div class="msg-head">
        <span>{sender}{isProcessNotice(message) && ' · Automated notice'}{timestamp !== null && ` · ${chatTime(timestamp)}`}</span>
        <CopyMessageId id={message.message_id} />
      </div>
    </>
  );
}

export function CopyMessageId({ id }: { id: string }) {
  const [feedback, setFeedback] = useState('');
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(''), 1600);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      setFeedback('Copied');
    } catch {
      setFeedback('Could not copy');
    }
  }

  return (
    <>
      <button type="button" class="message-id" aria-label="Copy message ID" aria-description={id}
        onClick={() => void copy()}>
        {feedback || id}
      </button>
      <span class="visually-hidden" role="status">{feedback}</span>
    </>
  );
}

export function MessageContent(p: { message: HeldMessage; attachments: boolean; fileHref: (id: string) => string | null }) {
  const html = typeof p.message.payload.html === 'string' && p.message.payload.html.trim() !== '' ? p.message.payload.html : undefined;
  const text = body(p.message);
  const progress = isProgress(p.message.payload);
  const { parts, on } = usePlaced(progress || html !== undefined ? '' : text);
  const read = useContext(InlineFiles)?.revision;
  const itemId = p.message.v2?.item_id;
  const revision = p.message.revision;
  const [manifest, setManifest] = useState<{ read: typeof read; itemId: string; revision: number; files: WireFile[] }>();
  useEffect(() => {
    if (!parts || !read || !itemId) return;
    let current = true;
    void read(itemId, revision).catch(() => []).then((files) => {
      if (current) setManifest({ read, itemId, revision, files });
    });
    return () => { current = false; };
  }, [parts, read, itemId, revision]);

  if (parts && manifest && manifest.read === read && manifest.itemId === itemId && manifest.revision === revision) {
    return <PlacedBody parts={parts} textClass="msg-body" spaced files={manifest.files}
      listedFiles={p.message.files} download={p.attachments} fileHref={p.fileHref} />;
  }
  return (
    <>
      {html !== undefined ? <InlineHtml html={html} /> : text && <p class="msg-body">{progress ? linkify(text) : <Markdown text={text} spaced attachments={on} />}</p>}
      {p.message.files.length > 0 && (
        <div class="files">
          {p.message.files.map((file, i) => (
            <FileRow key={`${i}\u0000${file.name}`} file={file} download={p.attachments} fileHref={p.fileHref} />
          ))}
        </div>
      )}
    </>
  );
}
