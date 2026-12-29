// What the UI asks of the tab's connection to the Server: the client API v2
// session (src/v2/session.ts) provides it.

import type { OpenContext } from './state/importance';
import type { State } from './state/store';
import type { ChatSend, HeldMessage, Json, WireFile } from './state/types';
import type { FocusScreen } from './v2/focus';
import type { NotificationOpenResult } from './v2/browserPush';

export type ShowDestination = { target: 'message' | 'chat' | 'thread'; key: string; from?: 'notification' } | { target: 'url'; url: string };

export interface MessageSearchPage {
  messages: HeldMessage[];
  nextPage?: string;
}

export interface ClientSession {
  start(): void;
  stop(): void | Promise<void>;
  reportFocus?(screen: FocusScreen): void;
  /** The person intentionally opened a screen; older held Shows must yield. */
  opened?(): void;
  /** Navigate an accessible Show target in the owning Focus tab. */
  onShow?(navigate: (destination: ShowDestination) => void): () => void;
  openNotification?(intent: string, owns: () => boolean): Promise<NotificationOpenResult>;
  /** Try now instead of waiting, for example when the network comes back. */
  nudge(): void;
  /** After a failure a retry will not fix: start again, keeping what the tab holds. */
  tryAgain(): void;
  loadMore(): Promise<boolean>;
  loadAllPages(): Promise<void>;
  searchMessages?(query: string, page: string | undefined, signal: AbortSignal): Promise<MessageSearchPage>;
  openSearchResult?(itemId: string, signal: AbortSignal): Promise<string>;
  markFyiSeen(m: HeldMessage): Promise<void>;
  dismissProgress(m: HeldMessage): Promise<void>;
  /** Mark items Seen (viewed) for this person on every client. Agents are
   * never told. Does nothing on a Server without it. */
  markSeen?(ms: HeldMessage[]): Promise<void>;
  /** Mark a message not pressing or buried, or `none` to undo. */
  setImportance?(m: HeldMessage, mark: 'not_pressing' | 'buried' | 'none', context: OpenContext): Promise<void>;
  /** The person opened a message's own view. Sent only where the account takes it. */
  reportOpened?(m: HeldMessage, context: OpenContext): void;
  /** Clear completed: dismiss these Progress bars. */
  dismissProgressAll?(ms: HeldMessage[]): Promise<boolean>;
  readConversation(m: HeldMessage): void;
  answer(m: HeldMessage, value: Json, label: string | null, opts?: { seen?: boolean; control: string; text?: string; note?: string; fileIds?: string[]; files?: ChatSend['files']; draft?: unknown; groups?: import('./v2/session').GroupAnswer[] }): Promise<void>;
  discardFile?(key: string): void;
  stageFile?(file: Blob, name: string, key: string): Promise<string>;
  noComment(m: HeldMessage): Promise<void>;
  retryAnswer(key: string): void | Promise<void>;
  editFailedAnswer(key: string): void;
  chat(m: HeldMessage, text: string, files: ChatSend['files']): Promise<void>;
  retryChat(opId: string): void;
  discardChat(opId: string): void;
  removeChatFile?(opId: string, fileId: string): void;
  markRead(key: string, seq: number): void;
  /** Whether answers and chat can be sent now. */
  canWrite(s: State): boolean;
  /** Where a file is downloaded from, by the id the message carries. */
  fileHref(id: string, shared?: boolean): string | null;
  downloadBytes?(id: string): Promise<ArrayBuffer> | undefined;
  revisionFiles?(itemId: string, revision: number): Promise<WireFile[]>;
  pictureBytes(id: string): Promise<ArrayBuffer>;
}
