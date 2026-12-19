import { useDateBoundary } from './useDateBoundary';
import { useEffect, useState } from 'preact/hooks';
import { body, chatTime, initials, isProcessNotice, isProgress, messageType, senderLabel, title, TYPE_ICON, viaSuffix } from '../state/message';
import type { HeldMessage } from '../state/types';
import { FileRow } from './FileRow';
import { Icon } from './Icon';
import { linkify } from './linkify';
import { Markdown } from './Markdown';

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
        <span class="initials" aria-hidden="true">{initials(sender)}</span>
        <span>{sender}{viaSuffix(sender, message.v2?.via)}{isProcessNotice(message) && ' · Automated notice'}{timestamp !== null && ` · ${chatTime(timestamp)}`}</span>
        <CopyMessageId id={message.message_id} />
      </div>
    </>
  );
}

function CopyMessageId({ id }: { id: string }) {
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
  const text = body(p.message);
  return (
    <>
      {text && <p class="msg-body">{isProgress(p.message.payload) ? linkify(text) : <Markdown text={text} spaced />}</p>}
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
