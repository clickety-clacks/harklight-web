import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ClientSession } from '../client';
import { AGENT_EXIT_REASON, retractedOnAgentExit } from '../state/message';
import { waitingQuestions } from '../state/questions';
import type { LocalAnswer, State, Store } from '../state/store';
import type { HeldMessage, WireFile } from '../state/types';
import type { Ui1Limits } from '../ui1/validate';
import { Detail, type AnswerChoice, type QuestionDraftMemory, type QuestionEditorHandle } from './Detail';
import { answerMessage } from './answerMessage';
import { Icon } from './Icon';

interface QuestionRecord {
  id: string;
  key: string;
  message: HeldMessage;
  memory: QuestionDraftMemory;
  entered: boolean;
  committed: boolean;
  editorVersion: number;
  operationKey?: string;
  local?: LocalAnswer;
  error?: string;
}

/** Only drafts and results of this page's sends, never task history. */
export interface QuestionsMemory {
  records: Map<string, QuestionRecord>;
  sending: boolean;
  listeners: Set<() => void>;
}
export const questionsMemory = (): QuestionsMemory => ({ records: new Map(), sending: false, listeners: new Set() });

export function QuestionsPage(p: {
  state: State; store: Store; session: ClientSession; memory: QuestionsMemory;
  notice?: ComponentChildren; close: () => void; phone: boolean; attachments: boolean; answerForms: boolean;
  imageUrl: (file: WireFile) => Promise<string | null>; ui1Limits?: Ui1Limits;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const editors = useRef(new Map<string, QuestionEditorHandle>());
  const busy = p.memory.sending;
  const [loading, setLoading] = useState(false);
  const [, redraw] = useState(0);
  const changed = useCallback(() => { for (const listener of p.memory.listeners) listener(); }, [p.memory]);
  useLayoutEffect(() => {
    const listener = () => redraw(n => n + 1);
    p.memory.listeners.add(listener);
    return () => { p.memory.listeners.delete(listener); };
  }, [p.memory]);
  useLayoutEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (!p.store.state.morePages) return;
    setLoading(true);
    void p.session.loadAllPages().finally(() => setLoading(false));
  }, []);

  const ranked = useMemo(() => waitingQuestions(p.state), [p.state.messages, p.state.view]);
  const currentIds = new Set<string>();
  const current: QuestionRecord[] = [];
  for (const row of ranked) {
    const id = `${row.key}\u0000${row.message.revision}`;
    let record = p.memory.records.get(id);
    if (!record) {
      record = { id, key: row.key, message: row.message, memory: {}, entered: false, committed: false, editorVersion: 0 };
      p.memory.records.set(id, record);
    }
    record.message = row.message;
    currentIds.add(id);
    current.push(record);
  }
  // A result keeps its operation identity after the frozen payload is released.
  // This also catches the existing session's automatic lost-response replay.
  for (const record of p.memory.records.values()) {
    const local = p.state.answers.get(record.key);
    // Detail and Questions share one operation per item/revision. A held
    // Detail answer is already entered: keep its payload and ordinary Retry.
    if (local?.resend?.op === 'answer' && local.requestRevision === record.message.revision && local.operationKey) {
      if (record.operationKey !== local.operationKey) record.editorVersion++;
      record.operationKey = local.operationKey;
      record.entered = true;
    }
    if (record.operationKey && local?.operationKey === record.operationKey) {
      record.local = local;
      if (local.state === 'accepted') record.committed = true;
    }
  }
  const retained = [...p.memory.records.values()].filter(record =>
    !currentIds.has(record.id) && !record.committed && record.entered);
  const records = [...current.filter(record => !record.committed), ...retained];
  const eligible = (record: QuestionRecord) => {
    const now = p.store.state.messages.get(record.key);
    return !!now && now.revision === record.message.revision && !now.terminal && now.v2?.shared?.can_answer !== false && record.local?.state !== 'refused';
  };
  const canWrite = p.session.canWrite(p.state);
  const hasAnswer = records.some(record => eligible(record) && record.local?.state !== 'sending' && (record.entered || !!record.local?.resend));
  const sent = [...p.memory.records.values()].filter(record => record.committed).length;

  const send = async () => {
    if (p.memory.sending || !p.session.canWrite(p.store.state)) return;
    const prepared: { record: QuestionRecord; answer?: AnswerChoice; retry?: boolean }[] = [];
    let invalid = false;
    for (const record of records) {
      record.error = undefined;
      if (record.committed || !eligible(record)) continue;
      const local = p.store.state.answers.get(record.key);
      if (local?.state === 'sending') continue;
      if (record.operationKey && local?.operationKey === record.operationKey && local.state === 'failed') {
        if (local.resend) prepared.push({ record, retry: true });
        else { record.error = 'Edit this answer before trying again.'; invalid = true; }
        continue;
      }
      const editor = editors.current.get(record.id);
      if (!editor?.entered) continue;
      const answer = editor.prepare();
      if (!answer) {
        record.error = 'Complete this answer before sending.';
        invalid = true;
      } else prepared.push({ record, answer });
    }
    changed();
    // Validate every entered answer before creating any new write intents.
    if (invalid || !prepared.length) return;
    p.memory.sending = true;
    changed();
    try {
      for (const { record, answer, retry } of prepared) {
        if (record.committed) continue;
        const now = p.store.state.messages.get(record.key);
        if (!eligible(record) || !now || !p.session.canWrite(p.store.state)) continue;
        const local = p.store.state.answers.get(record.key);
        if (record.operationKey && local?.state === 'accepted' && local.operationKey === record.operationKey) {
          record.committed = true;
          continue;
        }
        if (local?.state === 'sending') continue;
        if (retry) {
          if (!local || local.operationKey !== record.operationKey || local.state !== 'failed' || !local.resend) continue;
          await p.session.retryAnswer(record.key);
        } else if (answer) {
          // A Detail send may have started while this batch awaited another
          // item. Never replace that current revision's frozen operation.
          if (local?.resend?.op === 'answer' && local.requestRevision === now.revision) continue;
          const pending = answerMessage(p.session, now, answer);
          record.operationKey = p.store.state.answers.get(record.key)?.operationKey;
          await pending;
        }
        const result = p.store.state.answers.get(record.key);
        if (result?.operationKey === record.operationKey) {
          record.local = result;
          record.committed = result?.state === 'accepted';
        }
        changed();
      }
    } finally {
      p.memory.sending = false;
      changed();
    }
  };

  return <main class="questions-page" aria-labelledby="questions-title">
    <nav class="fyi-toolbar" aria-label="Questions controls">
      <button type="button" class="fyi-back" aria-label="Back to Inbox" onClick={p.close}><Icon name="fyi-back" /></button>
      <h1 id="questions-title" ref={heading} tabIndex={-1}>Questions</h1>
      <button type="button" class="btn" disabled={busy || !canWrite || !hasAnswer} onClick={() => void send()}>{busy ? 'Sending…' : 'Send'}</button>
    </nav>
    {p.notice}
    <div class="questions-body">
      <p class="msg-note">Answer the questions you want to send. Unanswered questions stay waiting.</p>
      {sent > 0 && <p role="status">{sent} {sent === 1 ? 'answer sent' : 'answers sent'}.</p>}
      {loading && <p role="status">Loading older questions…</p>}
      {!loading && p.state.morePages && <button type="button" class="btn btn--bordered" onClick={() => {
        setLoading(true);
        void p.session.loadAllPages().finally(() => setLoading(false));
      }}>Load older questions</button>}
      {!records.length && !p.state.morePages && <p>No questions are waiting.</p>}
      {records.map(record => <QuestionCard key={record.id} record={record} readOnly={!eligible(record)} busy={busy}
        local={record.local} state={p.state} session={p.session} canWrite={canWrite} phone={p.phone}
        attachments={p.attachments} answerForms={p.answerForms} imageUrl={p.imageUrl} ui1Limits={p.ui1Limits}
        register={(handle) => {
          if (handle) editors.current.set(record.id, handle);
          else editors.current.delete(record.id);
          const entered = !!handle && (handle.entered || !!record.operationKey);
          if (handle && entered !== record.entered) { record.entered = entered; changed(); }
        }} onEdit={() => {
          p.session.editFailedAnswer(record.key);
          record.operationKey = undefined;
          record.local = undefined;
          record.error = undefined;
          changed();
        }} />)}
    </div>
  </main>;
}

function QuestionCard(p: {
  record: QuestionRecord; readOnly: boolean; busy: boolean; local?: LocalAnswer; state: State;
  session: ClientSession; canWrite: boolean; phone: boolean; attachments: boolean; answerForms: boolean;
  imageUrl: (file: WireFile) => Promise<string | null>; ui1Limits?: Ui1Limits;
  register: (handle: QuestionEditorHandle | null) => void; onEdit: () => void;
}) {
  const latest = useRef(p);
  latest.current = p;
  const register = useCallback((handle: QuestionEditorHandle | null) => latest.current.register(handle), []);
  const current = p.state.messages.get(p.record.key);
  const exited = current && current.revision === p.record.message.revision && retractedOnAgentExit(current);
  const message = exited ? current : p.record.message;
  const exitRefusal = p.local?.reason === AGENT_EXIT_REASON;
  const failed = p.local?.state === 'failed' || p.local?.state === 'inactive';
  return <article class="questions-card">
    {p.readOnly && !exited && !exitRefusal && <p class="msg-note" role="status">This question changed or closed. Your earlier draft is kept below and will not be sent.</p>}
    {!p.readOnly && (failed || p.local?.state === 'refused') && <p class="msg-note msg-note--bad" role="status">Could not send this answer. Your draft is kept.</p>}
    {p.record.error && <p class="msg-note msg-note--bad" role="alert">{p.record.error}</p>}
    {failed && !p.readOnly && <button type="button" class="tool" disabled={p.busy} onClick={p.onEdit}>Edit answer</button>}
    <Detail key={p.record.editorVersion} message={message} questionEditor={{ memory: p.record.memory, register, locked: p.busy, readOnly: p.readOnly }}
      position={null} local={p.readOnly && !exitRefusal && p.local?.state !== 'failed' && p.local?.state !== 'sending' ? undefined : p.local}
      unread={false} phone={p.phone} attachments={p.attachments}
      answerForms={p.answerForms} choiceNotes={p.state.choiceNotes} ui1Notes={p.state.ui1Selections}
      ui1Limits={p.ui1Limits} imageUrl={p.imageUrl} canAct={p.canWrite && !p.readOnly}
      chatButton={false} onPrev={null} onNext={null} onBack={null} onChat={() => {}}
      onAnswer={() => {}} onSeen={() => {}} onRetry={() => {}} onEdit={p.onEdit}
      fileHref={id => p.session.fileHref(id, !!message.v2?.shared)} />
  </article>;
}
