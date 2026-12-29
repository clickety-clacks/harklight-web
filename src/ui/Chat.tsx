import { DiscardFile, StageFile, pastedImages } from './AnswerFiles';
import { Markdown } from './Markdown';
import { useDateBoundary } from './useDateBoundary';
import { chatTime, chatTimedOut, viaSuffix } from '../state/message';
import { isIncomingReply, isOwnTurn } from '../v2/model';
import type { Ref } from 'preact';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { captionOf, type Caption } from '../state/caption';
import type { ChatSend, HeldMessage, PickedFile, Thread, Turn } from '../state/types';
import { formatSize } from './format';
import { FileRow } from './FileRow';
import { InlineFiles, PlacedBody, usePlaced } from './PlacedBody';
import { insertRef, removeRefs } from '../state/attachmentRefs';
import { Icon } from './Icon';
import { UpdatePlaceholder } from './UpdatePlaceholder';
import { fadeIn, morph, morphing, riseIn, snap, type Snap, following, followBottom, toBottom, followSend, isGliding, stopped } from './motion';

/** A pending send's status fades when it changes (Sending to Sent); its first showing rides on the bubble's own morph. */
const shownState = new WeakMap<HTMLElement, string>();
const statusFade = (state: string) => (el: HTMLElement | null) => {
  if (!el) return;
  const was = shownState.get(el);
  shownState.set(el, state);
  if (was !== undefined && was !== state) fadeIn(el);
};

/** Fades the info beside a just-sent message in once, when it first appears. */
function useInfoFade(fresh: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  // Before paint, so the info never shows for a frame before it fades.
  useLayoutEffect(() => {
    if (fresh && !morphing()) ref.current?.querySelectorAll<HTMLElement>('.when, .turn-st').forEach(fadeIn);
  }, []);
  return ref;
}

export interface ChatProps {
  message: HeldMessage;
  sender: string;
  thread: Thread | undefined;
  replyTarget?: string;
  sends: ChatSend[];
  open: boolean;
  available: boolean;
  attachments: boolean;
  uploadCap: number | null;
  canSend: boolean;
  /** The account is paused: nothing can be sent or retried until it is back. */
  paused: boolean;
  /** Close the chat (the wide column, or the modal) and return to the message. */
  onClose: () => void;
  /** The wide layout's chat column rather than a modal. */
  column: boolean;
  /** The unsent text and files for this message, kept while the chat is closed. */
  draft: ChatDraft;
  onDraft: (d: ChatDraft) => void;
  onSend: (text: string, files: PickedFile[]) => void;
  onRetry: (opId: string) => void;
  onDiscard?: (opId: string) => void;
  onRemovePendingFile?: (opId: string, fileId: string) => void;
  onReplyVisible: (seq: number) => void;
  fileHref: (uploadId: string) => string | null;
}

export interface ChatDraft {
  text: string;
  files: PickedFile[];
}

/** The name a picked file goes under: "photo (2).png" when "photo.png" is already in the draft. */
function uniqueName(name: string, taken: PickedFile[]): string {
  const used = new Set(taken.map((x) => x.name));
  if (!used.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let n = 2; ; n++) {
    const candidate = `${stem} (${n})${ext}`;
    if (!used.has(candidate)) return candidate;
  }
}

function TurnCaption({ caption }: { caption: Caption | null }) {
  const el = useRef<HTMLSpanElement>(null);
  const was = useRef(caption?.text);
  // A status that changes while the chat is open (Sent, then Delivered) fades; nothing on first showing.
  useLayoutEffect(() => {
    if (was.current !== undefined && caption && was.current !== caption.text) fadeIn(el.current);
    was.current = caption?.text;
  }, [caption?.text]);
  if (!caption) return null;
  return (
    <span ref={el} class={caption.bad ? 'turn-st turn-st--bad' : 'turn-st'}>
      <span class="turn-st-text">{caption.text}</span>
      {/* After the words, so they do not move when it comes or goes. */}
      {(caption.ok || caption.bad) && <Icon name={caption.ok ? 'check' : 'warn'} />}
    </span>
  );
}

const HIDDEN_TURN_KINDS = ['lifecycle', 'revision', 'availability', 'result'];

function isUnknownTurn(turn: Turn): boolean {
  return !isConversationTurn(turn) && !HIDDEN_TURN_KINDS.includes(turn.kind);
}

function isConversationTurn(turn: Turn): boolean {
  return turn.kind === 'discussion' || turn.kind === 'reply';
}

/** What the conversation lists: replies, and the placeholder for an entry kind this build does not know. */
function isShownTurn(turn: Turn): boolean {
  return isConversationTurn(turn) || isUnknownTurn(turn);
}

/** An incoming turn's speaker, with the connection an agent, connector or Harklight entry came through. */
function whoLabel(turn: Turn, sender: string): string {
  const label = turn.speaker?.display_name ?? sender;
  const person = turn.author === 'person' || turn.speaker?.kind === 'person';
  return person ? label : `${label}${viaSuffix(label, turn.via)}`;
}

function ConversationTurn(p: {
  turn: Turn;
  turns: Turn[];
  sender: string;
  availability: Thread['availability'];
  attachments: boolean;
  fileHref: ChatProps['fileHref'];
  turnRef?: Ref<HTMLDivElement>;
  /** This turn just replaced a send that was pending in this open chat. */
  fresh?: boolean;
  /** An agent message that arrived while the chat is open, and its place among those arriving together. */
  arrival?: 'rise' | 'fade';
}) {
  const { turn } = p;
  const mine = isOwnTurn(turn);
  const info = useInfoFade(mine && !!p.fresh);
  const arrived = useRef<HTMLDivElement>(null);
  const { parts, on } = usePlaced(turn.text);
  useLayoutEffect(() => {
    if (p.arrival !== undefined && arrived.current) riseIn(arrived.current, p.arrival);
  }, []);
  if (isUnknownTurn(turn)) {
    return (
      <div ref={(el) => { (arrived as { current: HTMLDivElement | null }).current = el; if (p.turnRef) (p.turnRef as { current: HTMLDivElement | null }).current = el; }} class="turn">
        <span class="who">{mine ? 'You' : whoLabel(turn, p.sender)}{turn.postedAt != null && ` · ${chatTime(turn.postedAt)}`}</span>
        <UpdatePlaceholder />
      </div>
    );
  }
  return (
    <div ref={(el) => { (info as { current: HTMLDivElement | null }).current = el; (arrived as { current: HTMLDivElement | null }).current = el; if (p.turnRef) (p.turnRef as { current: HTMLDivElement | null }).current = el; }} class={mine ? 'turn turn--me' : 'turn'}
      data-turn={turn.id} data-seq={isIncomingReply(turn) && turn.seq !== null ? turn.seq : undefined}>
      <span class="who">{mine ? 'You' : whoLabel(turn, p.sender)}{turn.postedAt != null && <span class="when">{` · ${chatTime(turn.postedAt)}`}</span>}</span>
      {parts ? (
        <PlacedBody previews parts={parts} textClass="turn-text" files={turn.files} download={p.attachments} fileHref={p.fileHref} />
      ) : (
        <>
          <span class="turn-text"><Markdown text={turn.text} attachments={on} /></span>
          {turn.files.map((f, i) => (
            <FileRow showPreview key={`${i}\u0000${f.name}`} file={f} download={p.attachments} fileHref={p.fileHref} />
          ))}
        </>
      )}
      {mine && <TurnCaption caption={captionOf(turn, p.turns, p.availability)} />}
    </div>
  );
}

/** A send not yet taken: its text, and its files by name. */
function PendingBody(p: { send: ChatSend; fileHref: ChatProps['fileHref']; onRemove?: (fileId: string) => void }) {
  const s = p.send;
  const { parts, on } = usePlaced(s.text);
  const files = s.files.map((f) => ({ name: f.name, size: f.size }));
  const remove = p.onRemove && ((i: number) => () => p.onRemove!(s.files[i].id));
  if (parts) return <PlacedBody parts={parts} textClass="turn-text" files={files} download={false} fileHref={p.fileHref} onRemove={remove} />;
  return (
    <>
      <span class="turn-text"><Markdown text={s.text} attachments={on} /></span>
      {files.map((f, i) => (
        <FileRow key={s.files[i].id} file={f} download={false} fileHref={p.fileHref} onRemove={remove?.(i)} />
      ))}
    </>
  );
}

/** Reading an agent reply advances the account's read position (D-5). */
function useReplyReadPosition(
  content: { current: HTMLElement | null },
  thread: Thread | undefined,
  onReplyVisible: ChatProps['onReplyVisible'],
  scrollRoot?: { current: HTMLElement | null },
) {
  const turns = thread?.turns;
  useEffect(() => {
    const el = content.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      for (const turn of turns ?? []) {
        if (isIncomingReply(turn) && turn.seq !== null) onReplyVisible(turn.seq);
      }
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const seq = Number((entry.target as HTMLElement).dataset.seq);
          if (Number.isFinite(seq)) onReplyVisible(seq);
        }
      },
      { root: scrollRoot?.current ?? null, threshold: 0.5 },
    );
    el.querySelectorAll<HTMLElement>('[data-seq]').forEach((node) => io.observe(node));
    return () => io.disconnect();
  }, [content, scrollRoot, turns, onReplyVisible]);
}

export function SavedConversation(p: Pick<ChatProps, 'thread' | 'replyTarget' | 'sender' | 'attachments' | 'fileHref' | 'onReplyVisible'>) {
  useDateBoundary();
  const content = useRef<HTMLElement>(null);
  const target = useRef<HTMLDivElement>(null);
  const turns = p.thread?.turns ?? [];
  const shown = turns.filter(isShownTurn);
  const targetAvailable = shown.some((turn) => turn.id === p.replyTarget);
  useEffect(() => {
    if (targetAvailable) target.current?.scrollIntoView({ block: 'nearest' });
  }, [p.replyTarget, targetAvailable]);
  useReplyReadPosition(content, p.thread, p.onReplyVisible);
  if (!shown.length) return null;

  return (
    <section ref={content} aria-label="Conversation history">
      <h3>Conversation history</h3>
      {shown.map((turn) => (
        <ConversationTurn key={turn.id} turn={turn} turns={turns} sender={p.sender}
          availability={p.thread?.availability ?? null} attachments={p.attachments}
          fileHref={p.fileHref} turnRef={turn.id === p.replyTarget ? target : undefined} />
      ))}
    </section>
  );
}

export function Chat(p: ChatProps) {
  useDateBoundary();
  // The draft lives above the chat, per message, so closing the chat (Escape,
  // a click outside) and opening it again brings back what was being written.
  const [text, setTextState] = useState(p.draft.text);
  const [files, setFilesState] = useState<PickedFile[]>(p.draft.files);
  // Saved at once on every change, not in an effect: an effect can be skipped
  // when the chat closes right after a change.
  const draft = useRef<ChatDraft>(p.draft);
  const save = (d: ChatDraft) => {
    draft.current = d;
    p.onDraft(d);
  };
  const setText = (t: string) => {
    setTextState(t);
    save({ ...draft.current, text: t });
  };
  const setFiles = (f: PickedFile[]) => {
    setFilesState(f);
    save({ ...draft.current, files: f });
  };
  const stageFile = useContext(StageFile);
  const discardFile = useContext(DiscardFile);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const staging = files.some(file => file.staged && !file.file_id);
  const [error, setError] = useState<string | null>(null);
  const inline = !!useContext(InlineFiles) && p.attachments;
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const reply = useRef<HTMLDivElement>(null);
  const jumpedTo = useRef<string | undefined>(undefined);
  const sentFrom = useRef<{ snap: Snap | null; seen: Set<string> } | null>(null);
  const turns = p.thread?.turns ?? [];
  const targetAvailable = turns.some((turn) => turn.id === p.replyTarget);
  // A turn is fresh when it replaces a pending send while this chat stays open:
  // the pending row went away and an own turn showed up in the same update.
  const prior = useRef<{ ops: Set<string>; turns: Set<string>; loaded: boolean } | null>(null);
  const arrivals = useRef(new Map<string, 'rise' | 'fade'>()); // agent turns that arrived while open, with their place in the batch
  const seen = useRef({ key: '', ids: new Set<string>() }); // every turn this open chat has shown, kept through a refresh
  // Whether the reader was at the bottom before this update, measured from the layout as it was (the render comes before the DOM changes).
  const wasAtBottom = useRef(true);
  wasAtBottom.current = list.current ? following(list.current) : true;
  useLayoutEffect(() => (list.current ? followBottom(list.current) : undefined), []);
  const sendScroll = useRef(false); // a send always shows its own message
  const fresh = useRef(new Set<string>());
  const replaced = useRef(new Map<string, string>()); // a send's op_id to the turn that replaced it
  const flying = useRef(new Set<() => void>());
  // A send whose turn already shows (lookalike) is hidden until it settles.
  const pending = p.sends.filter((s) => s.key === `${p.message.sender_id}\u0000${p.message.message_id}` && !(s.lookalike && s.state === 'sending'));

  // A reply row opens at its turn. Otherwise keep the newest turn in view.
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    if (p.replyTarget && jumpedTo.current !== p.replyTarget) {
      const target = reply.current;
      if (target) {
        el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top;
        jumpedTo.current = p.replyTarget;
      }
      return;
    }
    if (!p.replyTarget) jumpedTo.current = undefined;
    // A reader who has scrolled up to older messages is not pulled down.
    // A send glides the history while its prompt flies; an agent message that rises scrolls for itself, just before it moves in.
    if (sendScroll.current) followSend(el);
    else if (wasAtBottom.current && !isGliding(el) && ![...arrivals.current.values()].includes('rise')) toBottom(el);
    sendScroll.current = false;
  }, [turns.length, pending.length, p.replyTarget, targetAvailable]);

  // The field fits its text however that changed: typing, a send that empties it, a restored draft.
  // Before the send's effect below, so its glide measures the history at its final size.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    const fit = () => {
      // The composer is held at its size while the field is measured, so the history never resizes for a measurement:
      // a list made taller for a moment has its scroll position cut back and does not get it returned.
      const form = el.form!;
      form.style.height = `${form.offsetHeight}px`;
      el.style.height = 'auto';
      if (el.value) el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
      form.style.height = '';
    };
    fit();
    // A narrow chat mounts before its dialog is shown, with nothing to measure yet: fit once it is, before paint.
    if (!el.offsetHeight) queueMicrotask(fit);
  }, [text, p.open, p.available]);

  // The sent message is what the field turns into: before the first paint of
  // its row it is held hidden, the field's ghost travels to it, then it shows.
  useLayoutEffect(() => {
    // The glide starts with the flight, before the list reports any change in its size, so that change does not snap it.
    if (sendScroll.current && list.current && pending.length > 0) {
      followSend(list.current);
      sendScroll.current = false;
    }
    const sent = sentFrom.current;
    if (!sent) return;
    const fresh = pending.find((s) => !sent.seen.has(s.op_id));
    if (!fresh) return;
    sentFrom.current = null;
    const id = fresh.op_id;
    const bubble = list.current?.querySelector<HTMLElement>(`[data-op="${CSS.escape(id)}"]`);
    if (!bubble) return;
    // Pending row first, then the settled turn that replaces it: always the newest of mine.
    // This morph follows its own message: its pending row, then the turn that replaced that send.
    const stop = morph(() => {
      const row = list.current?.querySelector<HTMLElement>(`[data-op="${CSS.escape(id)}"]`);
      if (row) return row;
      const turn = replaced.current.get(id);
      return turn ? list.current?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(turn)}"]`) ?? null : null;
    }, sent.snap, 'chat');
    if (stop) flying.current.add(stop);
  }, [pending.length]);
  // A reader at the end stays there when something above changes without adding a turn (scroll anchoring is off there).
  useLayoutEffect(() => {
    const el = list.current;
    // Not before a chat opened from a reply row has gone to its turn.
    if (el && !(p.replyTarget && jumpedTo.current !== p.replyTarget) && (wasAtBottom.current || stopped(el)) && !isGliding(el) && !morphing() && ![...arrivals.current.values()].includes('rise')) toBottom(el);
  }, [p.thread]);
  // Leaving the chat (another message, closing it) takes any flying box with it.
  useLayoutEffect(() => () => flying.current.forEach((stop) => stop()), []);

  useReplyReadPosition(list, p.thread, p.onReplyVisible, list);

  const availability = p.message.v2?.availability ?? p.thread?.availability ?? null;
  const closed = p.message.v2?.shared?.chat_writable === false || chatTimedOut(p.message);
  const away = availability === 'not_listening' || availability === 'gone';
  // Once shown, the note keeps its room while this chat is open: nothing moves when the agent is back.
  const noteFor = `${p.message.sender_id}\u0000${p.message.message_id}`;
  const noted = useRef<string | undefined>(undefined);
  if (away) noted.current = noteFor;
  const shown = turns.filter(isShownTurn);
  const empty = shown.length === 0 && pending.length === 0;
  if (prior.current && [...prior.current.ops].some((o) => !pending.some((s) => s.op_id === o))) {
    const gone = [...prior.current.ops].filter((o) => !pending.some((s) => s.op_id === o));
    const arrived = shown.filter((t) => isOwnTurn(t) && !prior.current!.turns.has(t.id));
    arrived.forEach((t, i) => {
      fresh.current.add(t.id);
      if (gone[i]) replaced.current.set(gone[i], t.id);
    });
  }
  // Agent messages that arrive at the end of an open chat whose history was already there and whose reader is at the bottom.
  if (seen.current.key !== (p.thread?.key ?? '')) seen.current = { key: p.thread?.key ?? '', ids: new Set() };
  if (prior.current?.loaded && p.thread?.entriesLoaded) {
    const known = seen.current.ids;
    const lastKnown = shown.reduce((at, t, i) => (known.has(t.id) ? i : at), -1);
    shown.forEach((t, i) => {
      if (i > lastKnown && !known.has(t.id) && !isOwnTurn(t) && !arrivals.current.has(t.id)) arrivals.current.set(t.id, wasAtBottom.current ? 'rise' : 'fade');
    });
  }
  useEffect(() => {
    prior.current = { ops: new Set(pending.map((s) => s.op_id)), turns: new Set(shown.map((t) => t.id)), loaded: !!p.thread?.entriesLoaded };
    for (const t of shown) seen.current.ids.add(t.id);
    arrivals.current.clear(); // each arrival is told to its turn once, as it mounts; a turn mounted again later is not new
  });

  /** Puts a reference to a picked file where the cursor is in the message. */
  const place = (index: number) => {
    const el = field.current;
    if (!el) return;
    const next = insertRef(el.value, el.selectionStart, index + 1, files[index].name);
    setText(next.text);
    el.value = next.text;
    el.focus();
    el.setSelectionRange(next.caret, next.caret);
  };

  const removeFile = (index: number) => {
    if (inline) setText(removeRefs(field.current?.value ?? text, index + 1));
    discardFile?.(files[index].id);
    setFiles(files.filter((_, i) => i !== index));
  };

  const submit = () => {
    // Read the field itself: a fast Enter can arrive before the re-render.
    const body = field.current?.value ?? text;
    if (!p.canSend || staging || (body.trim() === '' && files.length === 0)) return;
    sendScroll.current = true; // sending takes the view to the bottom
    // The field as it is now: the sent bubble grows out of it.
    sentFrom.current = { snap: snap(field.current, body), seen: new Set(pending.map((s) => s.op_id)) };
    p.onSend(body, files);
    setText('');
    setFiles([]);
    setError(null);
  };

  const overCap = (file: File) => {
    if (p.uploadCap === null || file.size <= p.uploadCap) return false;
    setError(`${file.name} is larger than the ${formatSize(p.uploadCap)} limit. Nothing was sent.`);
    return true;
  };
  const upload = (picked: PickedFile) => {
    if (!stageFile) return;
    void stageFile(picked.file, picked.name, picked.id).then(file_id => {
      if (!live.current) return;
      setFiles(draft.current.files.map(f => f.id === picked.id ? { ...f, file_id } : f));
    }).catch(e => {
      if (!live.current) return;
      setFiles(draft.current.files.filter(f => f.id !== picked.id));
      setError(e instanceof Error ? e.message : 'File could not be uploaded.');
    });
  };
  useEffect(() => { p.draft.files.filter(f => f.staged && !f.file_id).forEach(upload); }, []);

  const pick = (list: FileList | null) => {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (overCap(f)) continue;
      next.push({ id: crypto.randomUUID(), name: uniqueName(f.name, next), size: f.size, file: f });
    }
    setFiles(next);
  };

  const paste = (event: ClipboardEvent) => {
    if (!p.attachments || !stageFile) return;
    const images = pastedImages(event);
    if (!images.length) return;
    event.preventDefault();
    for (const file of images) {
      if (overCap(file)) continue;
      const picked = { id: crypto.randomUUID(), name: uniqueName(file.name, draft.current.files), size: file.size, file, staged: true };
      setFiles([...draft.current.files, picked]);
      upload(picked);
    }
  };

  return (
    <section class="chat" aria-label="Chat">
      <header class="chat-head">
        <h2 class="chat-title">Chat</h2>
        <button type="button" class="icon-btn" aria-label="Close chat" onClick={p.onClose}>
          <Icon name={p.column ? 'chev' : 'xmark'} />
        </button>
      </header>
      <div class="turns" ref={list}>
        {!p.available && <p class="chat-empty">Chat is not available yet.</p>}
        {p.available && closed && <p class="chat-empty">This chat is closed.</p>}
        {p.available && !p.open && !closed && (
          <p class="chat-empty">
            <Icon name="chat" />
            {p.sender} did not open a chat for this message.
          </p>
        )}
        {p.available && empty && p.open && !closed && (
          <p class="chat-empty">
            <Icon name="chat" />
            Ask {p.sender} about this message.
          </p>
        )}
        {shown.map((turn) => (
          <ConversationTurn key={turn.id} turn={turn} turns={turns} sender={p.sender} availability={availability} fresh={fresh.current.has(turn.id)} arrival={arrivals.current.get(turn.id)}
            attachments={p.attachments} fileHref={p.fileHref} turnRef={turn.id === p.replyTarget ? reply : undefined} />
        ))}
        {pending.map((s) => (
          <div key={s.op_id} class="turn turn--me" data-op={s.op_id}>
            <span class="who">You</span>
            <PendingBody send={s} fileHref={p.fileHref} onRemove={s.state === 'failed' && p.onRemovePendingFile ? (id) => p.onRemovePendingFile?.(s.op_id, id) : undefined} />
            <span ref={statusFade(s.state)} class={s.state === 'failed' ? 'turn-st turn-st--bad' : 'turn-st'}>
              {s.state === 'sending' && 'Sending'}
              {s.state === 'sent' && 'Sent'}
              {s.state === 'closed' && (s.reason === 'unsupported' ? 'Not sent. This message has no chat.' : 'Not sent. This chat is closed.')}
              {s.state === 'failed' && (
                <>
                  <Icon name="warn" />
                  {s.quota ? (
                    <>
                      {'Not sent. '}
                      {s.quota.message || (s.quota.billingUrl
                        ? 'Attachment storage is full.'
                        : 'Attachment storage is full. Contact your administrator.')}
                      {s.quota.billingUrl && <> <a href={s.quota.billingUrl} target="_blank" rel="noopener">Plan and billing</a></>}
                    </>
                  ) : s.reason?.startsWith('upload_cap_exceeded') ? 'Not sent. A file is over the size limit.' : 'Not sent.'}
                  {p.paused || s.reason === 'inactive_account' ? (
                    ' Messages are paused for this account.'
                  ) : closed ? null : (
                    <button type="button" class="link-btn" onClick={() => p.onRetry(s.op_id)}>
                      Retry
                    </button>
                  )}
                </>
              )}
              {(s.state === 'failed' || s.state === 'closed') && p.onDiscard && (
                <button type="button" class="link-btn" onClick={() => p.onDiscard?.(s.op_id)}>
                  Discard
                </button>
              )}
            </span>
          </div>
        ))}
      </div>
      {error && (
        <p class="chat-error" role="alert">
          {error}
        </p>
      )}
      {(away || noted.current === noteFor) && (
        <p class="chat-note" data-testid={away ? 'chat-away' : undefined} style={away ? undefined : { visibility: 'hidden' }}>
          {p.sender} isn't listening right now. What you send is kept and delivered when it's back.
        </p>
      )}
      {p.available && p.open && !closed && (
        <div class="composer-wrap">
          {files.length > 0 && (
            <div class="pending-files">
              {files.map((f, i) => (
                <FileRow
                  key={f.id}
                  file={{ name: f.name, size: f.size }}
                  preview={f.file}
                  download={false}
                  fileHref={p.fileHref}
                  onPlace={inline ? () => place(i) : undefined}
                  onRemove={() => removeFile(i)}
                />
              ))}
            </div>
          )}
          <form
            class="composer"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            {p.attachments && (
              <>
                <button
                  type="button"
                  class="square"
                  aria-label="Attach a file"
                  onClick={() => picker.current?.click()}
                >
                  <Icon name="plus" />
                </button>
                <input
                  ref={picker}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => {
                    pick((e.currentTarget as HTMLInputElement).files);
                    (e.currentTarget as HTMLInputElement).value = '';
                  }}
                />
              </>
            )}
            <textarea
              ref={field}
              onPaste={paste}
              class="compose-field"
              rows={1}
              placeholder="Write a message…"
              aria-label="Write a message"
              value={text}
              onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <button type="submit" class="square square--send" aria-label="Send message" disabled={!p.canSend || staging || (text.trim() === '' && files.length === 0)}>
              <Icon name="send" />
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
