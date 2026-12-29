import { AnswerFiles, pastedImages, useAnswerFiles } from './AnswerFiles';
import { FileRow } from './FileRow';
import { AnswerRadioGroup } from './AnswerRadioGroup';
import type { Ui1Limits } from '../ui1/validate';
import type { ComponentChildren } from 'preact';
import { useContext, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { morph, morphAnswer, snap, snapAnswer, type AnswerSnap, type Snap } from './motion';
import {
  answerForm,
  answeredText,
  createdAt,
  isProgress,
  messageType,
  title,
  type Choice,
  type ChoiceGroup,
  belongsToReplied,
} from '../state/message';
import { acknowledged, type LocalAnswer } from '../state/store';
import { barOf } from '../state/progress';
import type { GroupAnswer } from '../v2/session';
import { keyOf, type HeldMessage, type Json, type PickedFile, type WireFile } from '../state/types';
import { compose, emptyDraft, summarize, terminalScene, type Draft } from '../ui1/form';
import { Scene, SubmittedAnswer } from '../ui1/Ui1Form';
import { submittedDraft } from '../ui1/submissions';
import { AccountContext } from '../accounts';
import { NoteField, noteCardClass } from './choiceNote';
import { Markdown, visibleText } from './Markdown';
import { MessageContent, MessageHeading } from './MessageContent';
import { ProgressWidget } from './ProgressWidget';
import { Icon } from './Icon';
import type { ImportanceLine } from '../state/importance';
import { ImportanceWords, type MarkWrite } from './QuietControl';
import { UpdatePlaceholder } from './UpdatePlaceholder';

export type AnswerChoice = { fileIds?: string[]; files?: PickedFile[] } & (
  | { kind: 'value'; choice: Choice; note?: string }
  | { kind: 'text'; choice: Choice; text: string }
  | { kind: 'no_comment' }
  | { kind: 'ui1'; answer: unknown; summary: string; draft: Draft }
  | { kind: 'groups'; answers: GroupAnswer[]; summary: string; draft: GroupsDraft });

/** A grouped request's answers in progress: each question's pick, Other text and note. */
export interface GroupsDraft {
  picks: Record<string, string>;
  texts: Record<string, string>;
  notes: Record<string, string>;
}

const emptyGroups = (): GroupsDraft => ({ picks: {}, texts: {}, notes: {} });

/** Only the currently open ordinary choice screen, across responsive remounts. */
export interface ChoiceDraftMemory {
  current?: { picked: string | null; text: string; note: string; files?: PickedFile[] };
}

export interface QuestionDraftMemory {
  current?: { picked: string | null; text: string; note: string; files?: PickedFile[]; form: Draft; groups: GroupsDraft };
}

export interface QuestionEditorHandle {
  entered: boolean;
  prepare: () => AnswerChoice | null;
}

export interface DetailProps {
  /** Page-only editor: preparation never writes. Ordinary Detail is unchanged. */
  questionEditor?: {
    memory: QuestionDraftMemory;
    register: (handle: QuestionEditorHandle | null) => void;
    locked: boolean;
    readOnly: boolean;
  };
  message: HeldMessage;
  choiceDraft?: ChoiceDraftMemory;
  position: { index: number; total: number } | null;
  local: LocalAnswer | undefined;
  unread: boolean;
  /** Buried, or the mark and its Undo, on the message's metadata line. */
  importance?: { value: ImportanceLine; priority: 'urgent' | 'high' | null; onMark: (mark: MarkWrite) => void };
  dismissControl?: import('preact').ComponentChildren;
  /** Show the chat button in the bar (chat is not already on screen). */
  chatButton: boolean;
  savedHistory?: ComponentChildren;
  phone: boolean;
  attachments: boolean;
  /** Draw custom answer forms (attention-client.ui/1). */
  answerForms: boolean;
  choiceNotes?: boolean;
  /** Offer an optional note on each custom form pick (the Server takes selections). */
  ui1Notes?: boolean;
  /** The custom-screen bounds the Server published, when it did. */
  ui1Limits?: Ui1Limits;
  imageUrl: (f: WireFile) => Promise<string | null>;
  canAct: boolean;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  hideAdjacent?: boolean;
  backLabel?: string;
  onBack: (() => void) | null;
  onChat: () => void;
  onAnswer: (a: AnswerChoice) => void;
  onSeen: (value: Json) => void;
  /** The Progress page is on: today's Seen action reads Acknowledge, and
   * Progress offers neither Seen nor Acknowledge (it is cleared instead). */
  progressSeen?: boolean;
  /** Send the failed submission again, unchanged. */
  onRetry: () => void;
  /** Turn a failed written answer back into a draft; the next send is new. */
  onEdit: () => void;
  fileHref: (uploadId: string) => string | null;
}

export function Detail(p: DetailProps) {
  const m = p.message;
  const root = useRef<HTMLElement>(null);
  const from = useRef<Snap | null>(null);
  const fromAnswer = useRef<AnswerSnap | null>(null);
  const pickedEl = () => root.current?.querySelector<HTMLElement>('[role="radiogroup"] .choice.choice--on');
  const type = messageType(m.payload);
  const form = answerForm(m.payload, { enabled: p.answerForms, fileNames: m.firstFiles.map((f) => f.name), limits: p.ui1Limits }, p.choiceNotes);
  // A failed or sending written answer reopens as it was sent, so its text
  // and its Retry survive leaving the message and coming back.
  const held = p.local && (p.local.state === 'failed' || p.local.state === 'sending') ? p.local : null;
  const saved = !held ? p.questionEditor?.memory.current : undefined;
  const retained = saved ?? (form.kind === 'choices' && !held ? p.choiceDraft?.current : undefined);
  const [picked, setPicked] = useState<string | null>(() => held
    ? (held.text !== undefined || held.note !== undefined || (p.questionEditor && form.kind === 'choices') ? held.control : null)
    : retained?.picked ?? null);
  const [text, setText] = useState(() => held?.text ?? retained?.text ?? '');
  const [note, setNote] = useState(() => held?.note ?? retained?.note ?? '');
  const attachments = useAnswerFiles(held?.files ?? retained?.files);
  const [draft, setDraft] = useState<Draft>(() => (held?.control === 'form' && held.draft ? (held.draft as Draft) : saved?.form ?? emptyDraft()));
  const [groups, setGroups] = useState<GroupsDraft>(() => (held?.control === 'groups' && held.draft ? (held.draft as GroupsDraft) : saved?.groups ?? emptyGroups()));
  const [formError, setFormError] = useState<string | null>(null);

  // The control the person tapped carries the submission's state: a spinner
  // while sending, its done state once the Server confirms, or the failure mark with
  // Retry. No status lines.
  const local = p.local;
  // Sending No comment discards these uploads. Clear the editor too, even
  // when that send fails and the person goes on to choose another answer.
  useLayoutEffect(() => {
    if (local?.noComment) attachments.files.forEach(file => attachments.remove(file.id));
  }, [local?.noComment, local?.operationKey]);
  const sending = local?.state === 'sending';
  const failed = local?.state === 'failed';
  const choose = (id: string | null) => {
    if (p.questionEditor && failed) p.onEdit();
    setPicked(id);
  };
  const seenDone = acknowledged(m, local);
  const answered = !seenDone && belongsToReplied(m, !!local && !local.seen && local.state === 'accepted');
  // Refused, which Retry cannot fix: the message closed, was retracted, or
  // changed. Closed and retracted end the answer; changed shows the controls
  // again for the current message.
  const refused = local?.state === 'refused' ? (local.reason ?? 'closed') : null;
  const ended = refused === 'closed' || refused === 'retracted';
  // Only an answer the Server took may speak for the message; a refused one
  // (say, the phone answered first) never shows as the answer.
  const kept = local?.state === 'accepted' ? local : undefined;
  // A custom form's sent answer, when this browser kept it: what was picked,
  // with its pictures. Without it the card says Answered; a form's raw result
  // is never shown as the answer.
  const noComment = m.terminal?.state === 'no_comment' || !!kept?.noComment;
  const account = useContext(AccountContext);
  const submitted =
    form.kind === 'ui1' && answered && !noComment
      ? (submittedDraft(m, form.doc, account) ?? (kept?.control === 'form' && kept.draft ? (kept.draft as Draft) : null))
      : null;
  const shared = m.v2?.shared;
  const canRespond = !shared || shared.answer_policy === null || shared.can_answer;
  const open = canRespond && m.terminal === null && !answered && !seenDone && !ended;
  useLayoutEffect(() => {
    if (p.choiceDraft && form.kind === 'choices') {
      p.choiceDraft.current = open && !held ? { picked, text, note, files: attachments.files } : undefined;
    }
  }, [p.choiceDraft, form.kind, open, held, picked, text, note, attachments.files]);
  // A line only when the reason is not already visible where they tapped:
  // once the message shows its own closed or retracted state, it says why.
  const refusalLine = refused && m.terminal === null ? (REFUSAL_TEXT[refused] ?? REFUSAL_TEXT.closed) : null;
  // Picking and typing stay open while the connection is down; only sending waits.
  const editable = open && !sending && !p.questionEditor?.locked && !p.questionEditor?.readOnly;
  const canAnswer = editable && p.canAct && !(p.attachments && attachments.busy);
  const control = held?.control ?? null;
  const statusOf = (id: string): Status => (control === id ? (sending ? 'sending' : 'failed') : null);

  // While the answer is on its way the picked option (spinner and all) is kept
  // as it looks, so the answered card can grow out of exactly that.
  useLayoutEffect(() => {
    if (sending) fromAnswer.current = snapAnswer(pickedEl()) ?? fromAnswer.current;
  });
  const choices = form.kind === 'choices' ? form.choices : form.kind === 'ui1' && form.reply ? [form.reply] : [];
  const replyControl = control !== null && choices.some((c) => c.kind === 'text' && c.id === control);
  // A grouped request's answer is held and retried like a custom form's.
  const formControl = control === 'form' || control === 'groups';
  // A failed written answer is held exactly as sent: Retry resends it, and
  // Edit, or typing into it, turns it back into a draft whose send is a new
  // answer.
  const replyFrozen = failed && replyControl && picked === control;
  const formFrozen = failed && formControl && picked !== 'no_comment';
  const noteFrozen = failed && local?.note !== undefined && picked === control;
  const barRetry = replyFrozen || formFrozen;
  // A picked choice carries its own spinner and the checkmark is only disabled;
  // a written reply or a form has no control of its own, so the checkmark spins.
  const barSpins = sending && (formControl || replyControl);
  const pickedChoice = choices.find((c) => c.id === picked) ?? null;
  // A custom form's checkmark stays on while the message is open; what is
  // missing is said when it is pressed, as on the phone.
  const ready =
    picked === 'no_comment' ||
    form.kind === 'ui1' ||
    (form.kind === 'groups' && form.groups.every((g) => groupAnswered(g, groups))) ||
    (!noteFrozen && pickedChoice !== null && (pickedChoice.kind === 'value' || text.trim() !== ''));

  const prepare = (): AnswerChoice | null => {
    // Frozen operations are retried by the owner; preparing never sends them anew.
    if (!ready || !canAnswer || barRetry || (p.attachments && attachments.busy)) return null;
    if (picked === 'no_comment') return { kind: 'no_comment', files: attachments.files };
    const files = p.attachments ? { files: attachments.files, fileIds: attachments.files.map(f => f.file_id!) } : {};
    if (form.kind === 'groups') {
      const answers = form.groups.map((g) => groupAnswer(g, groups, !!form.choiceNotes));
      return { ...files, kind: 'groups', answers, summary: groupLines(form.groups, answers.map((a) => ({ id: a.id, answer: answerOf(form.groups, a) }))).map((l) => l.text).join(' · '), draft: groups };
    }
    if (form.kind === 'ui1' && !(form.reply && picked === form.reply.id)) {
      const c = compose(form.doc, draft);
      if (!c.ok) {
        setFormError('Complete the response before sending your answer.');
        return null;
      }
      setFormError(null);
      return { ...files, kind: 'ui1', answer: c.answer, summary: summarize(form.doc, draft), draft };
    }
    if (pickedChoice?.kind === 'value') return { ...files, kind: 'value', choice: pickedChoice, ...(form.kind === 'choices' && form.choiceNotes ? { note } : {}) };
    if (pickedChoice) {
      // A page can contain several editors. Read only this question's field.
      const typed = root.current?.querySelector<HTMLTextAreaElement>('.rc-pane')?.value ?? text;
      if (typed.trim() !== '') return { ...files, kind: 'text', choice: pickedChoice, text: typed };
    }
    return null;
  };
  // A grouped request's checkmark stays pressable while questions remain:
  // it takes the reader to the next unanswered one instead of sending.
  const lastAsked = useRef(-1);
  const groupsIncomplete = open && form.kind === 'groups' && !ready;
  const goToUnanswered = () => {
    if (form.kind !== 'groups') return;
    const n = form.groups.length;
    for (let i = 1; i <= n; i++) {
      const at = (lastAsked.current + i) % n;
      if (groupAnswered(form.groups[at], groups)) continue;
      lastAsked.current = at;
      const el = root.current?.querySelectorAll('.choice-group')[at];
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'center' });
      return;
    }
  };
  const commit = () => {
    if (p.questionEditor) return; // Only the page's Send creates a write.
    if (groupsIncomplete && canAnswer && !barRetry) return goToUnanswered();
    const answer = prepare();
    if (answer) {
      // What was picked, as it looks now: the answered card grows out of it.
      const el = root.current?.querySelector<HTMLElement>('.choice--on, [role="radio"][aria-checked="true"]') ?? root.current?.querySelector<HTMLElement>('.choices, .choice-groups');
      fromAnswer.current = snapAnswer(pickedEl());
      from.current = snap(el, el?.querySelector<HTMLElement>('.choice-text, .ti')?.textContent ?? el?.textContent?.trim() ?? '');
      p.onAnswer(answer);
    }
  };
  const entered = picked !== null || Object.values(groups.picks).some(Boolean) ||
    [draft.selected, draft.actionText, draft.text, draft.points, draft.notes ?? {}]
      .some(part => Object.values(part).some(value => typeof value === 'string' ? value.trim() !== '' : value !== undefined));
  useLayoutEffect(() => {
    if (!p.questionEditor) return;
    p.questionEditor.memory.current = { picked, text, note, files: attachments.files, form: draft, groups };
    p.questionEditor.register({ entered, prepare });
  });
  const register = p.questionEditor?.register;
  useLayoutEffect(() => () => register?.(null), [register]);

  // A grouped request answered question by question: each question with its
  // answer, from the Server's outcome, or this browser's sent answer until it
  // arrives. Answered another way (a written reply, no outcome), it reads as any item.
  const ownGroupLines =
    form.kind === 'groups' && answered && !noComment
      ? groupLines(
          form.groups,
          m.terminal?.outcome?.kind === 'groups'
            ? (m.terminal.outcome.groups ?? [])
            : !m.terminal?.outcome && kept?.control === 'groups' && kept.draft
              ? form.groups.map((g) => ({ id: g.id, answer: answerOf(form.groups, groupAnswer(g, kept.draft as GroupsDraft, !!form.choiceNotes)) }))
              : [],
        )
      : [];

  // With the Progress page, Progress is cleared rather than acknowledged.
  const noAck = !!p.progressSeen && isProgress(m.payload);
  const isSeenForm = form.kind === 'seen';
  const writing = pickedChoice?.kind === 'text';
  const seenButton = (bar: boolean) => open && form.kind === 'seen' && !noAck && (
    <SeenButton
      ack={p.progressSeen}
      status={statusOf('seen')}
      bar={bar}
      disabled={!canAnswer && !failed}
      onSeen={() => p.onSeen(form.value)}
      onRetry={p.onRetry}
    />
  );
  const noCommentCard = open && !isSeenForm && (
    <ChoiceCard
      choice={{ id: 'no_comment', label: 'No comment', kind: 'value', suggested: false }}
      on={picked === 'no_comment'}
      compact={form.kind === 'choices' && writing}
      status={statusOf('no_comment')}
      dim={sending && control !== 'no_comment'}
      disabled={!editable}
      onRetry={p.questionEditor ? undefined : p.onRetry}
      onPick={() => {
        if (form.kind === 'groups' && formFrozen) p.onEdit();
        choose('no_comment');
        if (form.kind === 'groups') setGroups(emptyGroups());
        if (form.kind === 'ui1') setDraft({ ...draft, selected: {} });
      }}
    />
  );

  const answerFiles = (field?: ComponentChildren) => <AnswerFiles {...attachments} add={files => { if (failed) p.onEdit(); attachments.add(files); }} remove={id => { if (failed) p.onEdit(); attachments.remove(id); }} disabled={!editable}>{field}</AnswerFiles>;
  const answerField = (field: ComponentChildren) => p.attachments ? answerFiles(field) : field;
  const inlineFiles = form.kind === 'choices' && (choices.some(c => c.id === picked && c.kind === 'text') || form.choiceNotes && !!picked)
    || form.kind === 'ui1' && !!form.reply && picked === form.reply.id;
  return (
    <section ref={root} class={`detail type-${type}${noAck ? ' detail--progress' : ''}`} aria-label={visibleText(title(m))} data-screen
      onPaste={e => { if (!p.attachments || !editable || !(e.target instanceof HTMLTextAreaElement)) return; const images = pastedImages(e); if (images.length) { e.preventDefault(); if (failed) p.onEdit(); attachments.add(images); } }}>
      {!p.questionEditor && <div class="detail-bar">
        <div class="bar-group">
          {p.onBack && (
            <button type="button" class="tool tool--square" aria-label={p.backLabel ?? 'Back to inbox'} onClick={p.onBack}>
              <Icon name="back" />
            </button>
          )}
          {!p.phone && !p.hideAdjacent && (
            <button
              type="button"
              class="tool tool--square"
              aria-label="Previous message"
              disabled={!p.onPrev}
              onClick={() => p.onPrev?.()}
            >
              <Icon name="back" />
            </button>
          )}
          {p.position && (
            <span class="tool tool--static" aria-label={`Message ${p.position.index} of ${p.position.total}`}>
              {p.position.index} of {p.position.total}
            </span>
          )}
          {!p.phone && !p.hideAdjacent && (
            <button
              type="button"
              class="tool tool--square"
              aria-label="Next message"
              disabled={!p.onNext}
              onClick={() => p.onNext?.()}
            >
              <Icon name="chev" />
            </button>
          )}
        </div>
        <div class="bar-group">
          {p.dismissControl}
          {p.chatButton && !p.phone && <ChatButton unread={p.unread} onChat={p.onChat} />}
          {open && formFrozen && (
            <button type="button" class="tool" onClick={p.onEdit}>
              Edit
            </button>
          )}
          {open && !isSeenForm && barRetry && (
            <button
              type="button"
              class="tool tool--retry"
              data-testid={formFrozen ? 'form-failed' : undefined}
              onClick={p.onRetry}
              disabled={!p.canAct}
            >
              {formFrozen && <FailMark />}
              Retry
            </button>
          )}
          {open && !isSeenForm && !barRetry && (
            <button
              type="button"
              class={barSpins ? 'tool tool--square tool--commit tool--busy' : groupsIncomplete ? 'tool tool--square tool--commit tool--incomplete' : 'tool tool--square tool--commit'}
              aria-label={barSpins ? 'Sending' : form.kind === 'ui1' ? String((form.doc.submission as Record<string, unknown>).label) : 'Send answer'}
              disabled={(!ready && !groupsIncomplete) || !canAnswer}
              onClick={commit}
            >
              {barSpins ? <span class="spinner" aria-hidden="true" /> : <Icon name="check" />}
            </button>
          )}
          {seenButton(true)}
        </div>
      </div>}
      <div class="detail-scroll">
        <div class="detail-body">
          {!noAck && <MessageHeading message={m} timestamp={createdAt(m)} />}
          {p.importance && (
            <p class="msg-mark">
              {p.importance.priority ? `${p.importance.priority === 'urgent' ? 'Urgent' : 'High priority'} · `
                : form.kind !== 'seen' && canRespond && 'Needs an answer · '}
              <ImportanceWords value={p.importance.value} offer="buried" disabled={!p.canAct} onMark={p.importance.onMark} />
            </p>
          )}
          {noAck && <ProgressWidget bar={barOf(keyOf(m), m)} />}
          {!!shared?.members.length && (
            <ul class="shared-members" aria-label="Shared with">
              {shared.members.map(({ person, seen_revision }) => (
                <li key={person.id}>{person.display_name} · {seen_revision === m.revision ? 'Seen' : 'Unseen'}</li>
              ))}
            </ul>
          )}
          <MessageContent message={m} attachments={p.attachments} fileHref={p.fileHref} />

          {m.terminal?.retracted && <p class="msg-note">The sender retracted this message.</p>}
          {!m.terminal?.retracted && m.terminal?.state === 'expired' && !answered && !seenDone && (
            <p class="msg-note">This message expired.</p>
          )}
          {!m.terminal?.retracted && m.terminal?.state === 'cleared' && !answered && !seenDone && (
            <p class="msg-note">This message was cleared.</p>
          )}

          {answered && (
            <AnsweredCard
              from={from}
              // The option-to-card morph is for one picked option; grouped and form answers say more than that.
              fromAnswer={form.kind === 'choices' ? fromAnswer : undefined}
              by={m.terminal?.speaker?.display_name}
              files={p.attachments ? m.terminal?.files : undefined}
              note={m.terminal?.outcome?.note ?? kept?.note}
              text={noComment ? 'No comment' : (answeredText(m, kept?.label ?? null) ?? 'Answered')}
              picks={
                form.kind === 'ui1' && submitted ? (
                  <SubmittedAnswer ctx={{ doc: form.doc, draft: submitted, onDraft: null, files: m.firstFiles, imageUrl: p.imageUrl }} />
                ) : ownGroupLines.length ? (
                  <GroupLines lines={ownGroupLines} />
                ) : undefined
              }
            />
          )}
          {shared?.answers.filter(({ terminal }) => terminal.answer_id !== m.terminal?.answerId).map(({ terminal }) => (
            <AnsweredCard
              key={terminal.answer_id}
              by={terminal.speaker?.display_name}
              files={p.attachments ? terminal.files : undefined}
              note={terminal.answer?.note}
              text={terminal.answer?.label ?? terminal.answer?.text ?? (terminal.answer?.kind === 'no_comment' ? 'No comment' : 'Answered')}
              picks={form.kind === 'groups' && terminal.answer?.kind === 'groups' && terminal.answer.groups?.length ? <GroupLines lines={groupLines(form.groups, terminal.answer.groups)} /> : undefined}
            />
          ))}
          {/* Acknowledged keeps its confirmation; a seen item carries no mark. */}
          {seenDone && !noAck && p.progressSeen && (
            <span class="tool tool--seen seen-under seen-done" data-testid="seen-done">
              <Icon name="check" />
              Acknowledged
            </span>
          )}

          {refusalLine && (
            <p class="msg-note" data-testid="refused-reason">
              {refusalLine}
            </p>
          )}

          {seenButton(false)}

          {form.kind === 'unknown' && <UpdatePlaceholder />}
          {open && form.kind === 'unknown' && (
            <AnswerRadioGroup label="No comment">
              {noCommentCard}
            </AnswerRadioGroup>
          )}
          {open && form.kind === 'choices' && form.notShown && (
            <p class="msg-note">The custom answer screen for this message is not shown here. You can reply in plain text.</p>
          )}
          {open && form.kind === 'choices' && (
            <AnswerRadioGroup label="Answer">
              {choices.map((c) =>
                c.kind === 'text' ? (
                  <ReplyCard
                    key={c.id}
                    choice={c}
                    on={picked === c.id}
                    text={text}
                    status={statusOf(c.id)}
                    dim={sending && control !== c.id}
                    disabled={!editable}
                    frozen={replyFrozen && control === c.id}
                    onPick={() => choose(c.id)}
                    answerField={answerField}
                    onText={setText}
                    onSubmit={commit}
                    onEdit={p.onEdit}
                  />
                ) : (
                  // A picked choice's optional note sits in the same card frame and
                  // text field as the written choice, keeping the choice itself.
                  <div key={c.id} class={form.choiceNotes && picked === c.id ? noteCardClass(statusOf(c.id), sending && control !== c.id) : undefined}>
                    <ChoiceCard
                      choice={c}
                      on={picked === c.id}
                      compact={writing}
                      status={statusOf(c.id)}
                      dim={sending && control !== c.id}
                      disabled={!editable}
                      onPick={() => choose(c.id)}
                      onRetry={p.questionEditor ? undefined : p.onRetry}
                    />
                    {form.choiceNotes && picked === c.id && (
                      <>
                        {answerField(<NoteField value={note} disabled={!editable} onInput={(v) => { if (failed) p.onEdit(); setNote(v); }} />)}
                        {failed && control === c.id && (
                          <button type="button" class="tool tool--inline rc-edit" onClick={p.onEdit}>Edit</button>
                        )}
                      </>
                    )}
                  </div>
                ),
              )}
              {noCommentCard}
            </AnswerRadioGroup>
          )}
          {open && form.kind === 'groups' && (
            <div class="choice-groups">
              {form.groups.map((g) => {
                const pick = groups.picks[g.id];
                const writingHere = g.choices.some((c) => c.kind === 'text' && c.id === pick);
                // Changing a failed answer is an edit: the next send is new.
                const set = (part: keyof GroupsDraft, value: string) => {
                  if (formFrozen) p.onEdit();
                  setGroups((d) => ({ ...d, [part]: { ...d[part], [g.id]: value } }));
                };
                const pickChoice = (id: string) => {
                  set('picks', id);
                  if (picked === 'no_comment') choose(null);
                };
                return (
                  <div key={g.id} class="choice-group">
                    <p class="cg-question"><Markdown text={g.question} /></p>
                    <AnswerRadioGroup label={g.question}>
                      {g.choices.map((c) =>
                        c.kind === 'text' ? (
                          <ReplyCard
                            key={c.id}
                            choice={c}
                            on={pick === c.id}
                            text={groups.texts[g.id] ?? ''}
                            status={null}
                            disabled={!editable}
                            frozen={false}
                            focusOnPick
                            onPick={() => pickChoice(c.id)}
                            onText={(t) => set('texts', t)}
                            onSubmit={commit}
                            onEdit={p.onEdit}
                          />
                        ) : (
                          <div key={c.id} class={form.choiceNotes && pick === c.id ? noteCardClass(null, false) : undefined}>
                            <ChoiceCard
                              choice={c}
                              on={pick === c.id}
                              compact={writingHere}
                              status={null}
                              disabled={!editable}
                              onPick={() => pickChoice(c.id)}
                              onRetry={p.questionEditor ? undefined : p.onRetry}
                            />
                            {form.choiceNotes && pick === c.id && (
                              <NoteField value={groups.notes[g.id] ?? ''} disabled={!editable} onInput={(v) => set('notes', v)} />
                            )}
                          </div>
                        ),
                      )}
                    </AnswerRadioGroup>
                  </div>
                );
              })}
              <AnswerRadioGroup label="No comment">
                {noCommentCard}
              </AnswerRadioGroup>
            </div>
          )}
          {open && form.kind === 'ui1' && (
            <div class="u-form">
              <Scene
                node={form.doc.open as Record<string, unknown>}
                ctx={{
                  doc: form.doc,
                  draft,
                  onDraft: editable
                    ? (d) => {
                        // Changing a failed answer is an edit: its saved
                        // operation is dropped and the next send is new.
                        if (formFrozen) p.onEdit();
                        setDraft(d);
                        if (picked === 'no_comment' || (form.reply && picked === form.reply.id)) choose(null);
                      }
                    : null,
                  files: m.firstFiles,
                  imageUrl: p.imageUrl,
                  notes: p.ui1Notes === true,
                }}
              />
              <AnswerRadioGroup label={form.reply ? 'Other answers' : 'No comment'}>
                {form.reply && (
                  <ReplyCard
                    choice={form.reply}
                    on={picked === form.reply.id}
                    text={text}
                    status={statusOf(form.reply.id)}
                    dim={sending && control !== form.reply.id}
                    disabled={!editable}
                    frozen={replyFrozen && control === form.reply.id}
                    onPick={() => {
                      choose(form.reply!.id);
                      setDraft({ ...draft, selected: {} });
                    }}
                    answerField={answerField}
                    onText={setText}
                    onSubmit={commit}
                    onEdit={p.onEdit}
                  />
                )}
                {noCommentCard}
              </AnswerRadioGroup>
              {formError && (
                <p class="msg-note msg-note--bad" role="alert">
                  {formError}
                </p>
              )}
            </div>
          )}
          {p.attachments && open && picked !== 'no_comment' && (picked || form.kind === 'groups' || form.kind === 'ui1' || attachments.files.length > 0) && !inlineFiles && answerFiles()}
          {/* A closed custom form shows its declared closing scene, under the
              Answered or No comment card when there is one. */}
          {form.kind === 'ui1' && (m.terminal || answered) && !seenDone && !m.terminal?.retracted && (
            <div class="u-form">
              <Scene
                node={terminalScene(form.doc, m.terminal?.state ?? (kept?.noComment ? 'no_comment' : 'answered'))}
                ctx={{ doc: form.doc, draft: emptyDraft(), onDraft: null, files: m.firstFiles, imageUrl: p.imageUrl }}
              />
            </div>
          )}
          {p.savedHistory}
        </div>
      </div>
      {p.phone && p.chatButton && (
        <div class="fab">
          <ChatButton unread={p.unread} onChat={p.onChat} />
        </div>
      )}
    </section>
  );
}

export function ChatButton(p: { unread: boolean; onChat: () => void }) {
  return (
    <button type="button" class="tool tool--square" aria-label={p.unread ? 'Chat, unread reply' : 'Chat'} onClick={p.onChat}>
      <Icon name="chat" />
      {p.unread && (
        <span class="badge" aria-hidden="true">
          1
        </span>
      )}
    </button>
  );
}

type Status = 'sending' | 'failed' | null;

function ChoiceCard(p: {
  choice: Choice;
  on: boolean;
  compact: boolean;
  status: Status;
  /** Another control is sending: this one steps back. */
  dim?: boolean;
  disabled: boolean;
  onPick: () => void;
  onRetry?: () => void;
}) {
  const c = p.choice;
  const label = (
    <span class="ti">
      {c.label}
      {c.suggested && <span class="sug">Suggested</span>}
    </span>
  );
  if (p.status === 'failed') {
    return (
      <div class="choice choice--failed" data-testid="choice-failed">
        <FailMark />
        <span class="choice-text">{label}</span>
        {p.onRetry && <button type="button" class="tool tool--retry tool--inline" onClick={p.onRetry}>
          Retry
        </button>}
      </div>
    );
  }
  const cls = ['choice'];
  if (p.on || p.status === 'sending') cls.push('choice--on');
  if (p.status === 'sending') cls.push('choice--sending');
  if (p.dim) cls.push('choice--dim');
  return (
    <button
      type="button"
      role="radio"
      aria-checked={p.on}
      aria-busy={p.status === 'sending' || undefined}
      class={cls.join(' ')}
      disabled={p.disabled}
      onClick={p.onPick}
    >
      {p.status === 'sending' ? <span class="spinner mark-spinner" aria-label="Sending" role="img" /> : <span class="mark" aria-hidden="true" />}
      <span class="choice-text">
        {label}
        {!p.compact && c.description && <span class="de">{c.description}</span>}
      </span>
    </button>
  );
}

function ReplyCard(p: {
  choice: Choice;
  on: boolean;
  text: string;
  status: Status;
  dim?: boolean;
  disabled: boolean;
  /** Failed and held as sent: typing into it acts as Edit. */
  frozen: boolean;
  /** Take focus only when picked, not on every render: a grouped request
   * has an Other field per question, and they must not pull focus from each other. */
  focusOnPick?: boolean;
  answerField?: (field: ComponentChildren) => ComponentChildren;
  onPick: () => void;
  onText: (t: string) => void;
  onSubmit: () => void;
  onEdit: () => void;
}) {
  const focused = useRef(false);
  if (!p.on) focused.current = false;
  const cls = ['replycard'];
  if (p.on) cls.push('replycard--on');
  if (p.status === 'sending') cls.push('replycard--sending');
  if (p.status === 'failed') cls.push('replycard--failed');
  if (p.dim) cls.push('choice--dim');
  return (
    <div class={cls.join(' ')} data-testid={p.status === 'failed' ? 'reply-failed' : undefined}>
      <button
        type="button"
        role="radio"
        aria-checked={p.on}
        class="rc-head"
        aria-label={p.status === 'failed' ? `${p.choice.label}, couldn't send` : undefined}
        disabled={p.disabled}
        onClick={p.onPick}
      >
        {p.status === 'failed' ? <FailMark /> : <span class="mark" aria-hidden="true" />}
        {p.status !== 'failed' && <span class="ti">{p.choice.label}</span>}
      </button>
      {p.frozen && (
        <button type="button" class="tool tool--inline rc-edit" disabled={p.disabled} onClick={p.onEdit}>
          Edit
        </button>
      )}
      {p.on && (p.answerField ?? ((field: ComponentChildren) => field))(
        <textarea
          class="rc-pane"
          aria-label={p.choice.label}
          value={p.text}
          disabled={p.disabled}
          ref={(el) => {
            if (!el) return;
            if (p.focusOnPick) {
              // Once per pick: a field that already had text when picked
              // never takes focus later, when it is cleared.
              if (focused.current) return;
              focused.current = true;
              if (!p.text && document.activeElement !== el) el.focus();
            } else if (document.activeElement !== el && !p.text) el.focus();
          }}
          onInput={(e) => {
            if (p.frozen) p.onEdit();
            p.onText((e.currentTarget as HTMLTextAreaElement).value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              p.onSubmit();
            }
          }}
        />
      )}
    </div>
  );
}

/** Seen, in the bar and under the text: it spins while sending and comes back
 * as Retry Seen if the send fails. */
function SeenButton(p: { status: Status; bar?: boolean; ack?: boolean; disabled: boolean; onSeen: () => void; onRetry: () => void }) {
  const label = p.ack ? 'Acknowledge' : 'Seen';
  if (p.status === 'failed') {
    return (
      <button type="button" class={p.bar ? 'tool tool--retry' : 'tool tool--retry seen-under'} onClick={p.onRetry}>
        <FailMark />
        Retry {label}
      </button>
    );
  }
  const busy = p.status === 'sending';
  return (
    <button
      type="button"
      class={p.bar ? 'tool tool--seen' : 'tool seen-under'}
      aria-busy={busy || undefined}
      disabled={p.disabled || busy}
      onClick={p.onSeen}
    >
      {busy ? <span class="spinner" aria-hidden="true" /> : <Icon name={p.bar || p.ack ? 'check' : 'eye'} />}
      {label}
    </button>
  );
}

/** Why a refused answer was not taken: the Client PO's wording, the same in the app. */
const REFUSAL_TEXT: Record<string, string> = {
  stale_revision: 'This message changed. Answer again.',
  closed: 'This message was closed.',
  retracted: 'This message was retracted.',
};

/** A confirmed answer: the check and what was answered, with no heading. */
function AnsweredCard(p: { files?: WireFile[]; text: string; by?: string; note?: string; picks?: ComponentChildren; from?: { current: Snap | null }; fromAnswer?: { current: AnswerSnap | null } }) {
  const card = useRef<HTMLDivElement>(null);
  // Only an answer given here grows out of what was picked; one already there
  // when the message opened is simply shown.
  useLayoutEffect(() => {
    const el = card.current;
    let cancel: (() => void) | undefined;
    if (el && p.from?.current) {
      const a = p.fromAnswer?.current;
      cancel = a ? morphAnswer(el, a) : morph(el, p.from.current, 'answer');
      p.from.current = null;
      if (p.fromAnswer) p.fromAnswer.current = null;
    }
    return () => cancel?.();
  }, []);
  const text = p.by ? `Answered by ${p.by}${p.text === 'Answered' ? '' : ` · ${p.text}`}` : p.text;
  return (
    <div ref={card} class="answered" data-testid="answered">
      <span class="an-check" role="img" aria-label="Answered">
        <Icon name="check" />
      </span>
      <div>
      {p.picks ? (
        <div class="an-text an-text--picks">
          {p.by && <div>{`Answered by ${p.by}`}</div>}
          {p.picks}
          {p.note && <div class="an-note">{p.note}</div>}
        </div>
      ) : (
        <div class="an-text">{text}{p.note && <div class="an-note">{p.note}</div>}</div>
      )}
      {p.files?.map(f => <FileRow showPreview key={f.file_id} file={f} download fileHref={() => null} />)}
      </div>
    </div>
  );
}

/** The failure mark: a circled exclamation, named for screen readers. */
function FailMark() {
  return (
    <span class="fail-mark" role="img" aria-label="Couldn't send">
      <Icon name="alert" />
    </span>
  );
}


/** A group has its answer: a choice, or Other with some text. */
function groupAnswered(g: ChoiceGroup, d: GroupsDraft): boolean {
  const c = g.choices.find((c) => c.id === d.picks[g.id]);
  return !!c && (c.kind === 'value' || (d.texts[g.id] ?? '').trim() !== '');
}

/** What is sent for one group: its choice with any note, or its Other text alone. */
function groupAnswer(g: ChoiceGroup, d: GroupsDraft, notes: boolean): GroupAnswer {
  const c = g.choices.find((c) => c.id === d.picks[g.id]);
  if (c?.kind === 'value') {
    const note = notes ? (d.notes[g.id] ?? '').trim() : '';
    return { id: g.id, choice: c.id, ...(note ? { comment: note } : {}) };
  }
  return { id: g.id, comment: d.texts[g.id] ?? '' };
}

/** A sent group answer read as the Server's outcome reads, for the answered card before the Server's arrives. */
function answerOf(groups: ChoiceGroup[], a: GroupAnswer): GroupOutcome {
  const c = a.choice !== undefined ? groups.find((g) => g.id === a.id)?.choices.find((c) => c.id === a.choice) : undefined;
  return c ? { kind: 'choice', label: c.label, ...(a.comment ? { note: a.comment } : {}) } : { kind: 'reply', text: a.comment };
}

/** One group's answer as the Server's outcome or the person's own view carries it. */
type GroupOutcome = { kind: string; label?: string; choice?: { label: string }; text?: string; note?: string };

/** Each question with its answer, in the request's group order. */
function groupLines(groups: ChoiceGroup[], answers: { id: string; answer: GroupOutcome }[]) {
  return groups.flatMap((g) => {
    const a = answers.find((x) => x.id === g.id)?.answer;
    if (!a) return [];
    return [{ id: g.id, question: g.question, text: a.choice?.label ?? a.label ?? a.text ?? '', note: a.note }];
  });
}

function GroupLines(p: { lines: { id: string; question: string; text: string; note?: string }[] }) {
  return (
    <dl class="an-groups">
      {p.lines.map((l) => (
        <div key={l.id}>
          <dt><Markdown text={l.question} /></dt>
          <dd>
            {l.text}
            {l.note && <div class="an-note">{l.note}</div>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
