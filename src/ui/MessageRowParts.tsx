import { body, friendlyTime, initials, isProcessNotice, postedAt, senderLabel, TYPE_ICON, viaSuffix, type MessageType } from '../state/message';
import type { HeldMessage } from '../state/types';
import { Icon } from './Icon';
import { Markdown } from './Markdown';

export function MessageRowByline({ message, id }: { message: HeldMessage; id?: string }) {
  const sender = senderLabel(message);
  return <span class="row-head" id={id}>
    <span class="initials" aria-hidden="true">{initials(sender)}</span>
    <span class="sender">{sender}{viaSuffix(sender, message.v2?.via)}{isProcessNotice(message) && ' · Automated notice'}</span>
    <span class="time">{friendlyTime(postedAt(message))}</span>
  </span>;
}

export function MessageRowMark({ type, checked }: { type: MessageType; checked?: boolean }) {
  const request = type === 'request';
  const icon = checked ? 'row-check' : request ? 'row-reply' : TYPE_ICON[type];
  const tile = checked ? 'check' : request ? 'request' : null;
  return <span class={tile ? `row-symbol row-tile row-tile--${tile}` : 'row-symbol'}>
    <Icon name={icon} />
  </span>;
}

export function MessageRowPreview({ message, id }: { message: HeldMessage; id?: string }) {
  const preview = body(message);
  return preview ? <span class="row-body" id={id}><Markdown text={preview} links={false} /></span> : null;
}
