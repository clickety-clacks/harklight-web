import { formatDate } from './date-format';
// How one held message reads on screen: its type, its sender label, its
// answer controls and its status. Pure functions over the payload the Server
// delivered, so they are easy to test.

import { RawNumber, sameJson, stringify } from './json';
import { UI1_SCHEMA, validateUi1, type Ui1Limits } from '../ui1/validate';
import type { HeldMessage, Json, JsonObject } from './types';

export type MessageType = 'request' | 'info' | 'done' | 'warn' | 'error' | 'unknown';

/** The words shown in place of anything this build does not recognise. */
export const UPDATE_PLACEHOLDER_TEXT = "Can't show this message. Please update Harklight.";

export const AGENT_EXIT_REASON = 'asking_agent_exited';
export const AGENT_EXIT_RETRACTED = 'Retracted — asking agent exited.';
export const AGENT_EXIT_REFUSAL = "The asking agent exited, so this conversation can't receive new replies.";

export function retractedOnAgentExit(m: HeldMessage | undefined): boolean {
  return m?.terminal?.retracted === true && m.terminal.retractionCause === AGENT_EXIT_REASON;
}

export interface Choice {
  id: string;
  label: string;
  /** A value choice sends this value. A text choice has none. */
  value?: Json;
  kind: 'value' | 'text';
  description?: string;
  suggested: boolean;
}

export type AnswerForm =
  /** Read-only messages: Seen sends the declared Seen value. */
  | { kind: 'seen'; value: Json }
  /**
   * Choices and/or a text reply, sent with the checkmark. `notShown` is set
   * when the message carries a custom answer screen that is not drawn (the
   * Server replaced it, or this client cannot show it): the person gets the
   * plain Reply and is told so.
   */
  | { kind: 'choices'; choices: Choice[]; notShown?: boolean; choiceNotes?: boolean }
  /** A custom answer form (attention-client.ui/1) that passed the grammar,
   * with a plain written reply beside it where the Server takes one. */
  | { kind: 'ui1'; doc: JsonObject; reply?: Choice }
  /**
   * A message type, answer format or form this build does not recognise or
   * cannot draw: shown as the update placeholder (title and sender stay), and
   * only No comment is offered.
   */
  | { kind: 'unknown' }
  /** Several questions in one request (attention-client.choice-groups/1):
   * each group is answered like a single question, Other included. */
  | { kind: 'groups'; groups: ChoiceGroup[]; choiceNotes?: boolean };

const UNKNOWN: AnswerForm = { kind: 'unknown' };

/** One question of a grouped request, with its choices and its Other. */
export interface ChoiceGroup {
  id: string;
  question: string;
  choices: Choice[];
}

export const GROUPS_SCHEMA = 'attention-client.choice-groups/1';

const ACTIONS_SCHEMA = 'attention-client.actions/1';

function str(v: Json | undefined): string | undefined {
  return typeof v === 'string' && v !== '' ? v : undefined;
}

function isObject(v: Json | undefined): v is JsonObject {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** The Seen descriptor the Server accepts for an information message. */
export function seenValue(payload: JsonObject): Json | null {
  const ui = payload.answer_ui;
  if (!isObject(ui) || ui.schema !== ACTIONS_SCHEMA || !Array.isArray(ui.actions)) return null;
  if (ui.actions.length !== 1) return null;
  const a = ui.actions[0];
  if (!isObject(a) || a.id !== 'seen' || a.kind !== 'value' || !('value' in a)) return null;
  return a.value as Json;
}

const PLAIN_REPLY: Choice = { id: 'reply', label: 'Reply', kind: 'text', suggested: false };

/** The plain Reply a message with no screen gets, for a screen that cannot be shown. */
function plainReply(notShown: boolean): AnswerForm {
  return notShown ? { kind: 'choices', choices: [PLAIN_REPLY], notShown } : { kind: 'choices', choices: [PLAIN_REPLY] };
}

/**
 * How the message is answered. Custom forms are drawn only when `forms` is
 * on and the form passes the grammar against the item's file names. A
 * screen that cannot be drawn (unknown version, over a limit, malformed, or
 * forms off) falls back to the plain Reply, with No comment, and says so.
 */
export function answerForm(
  payload: JsonObject,
  forms?: { enabled: boolean; fileNames: string[]; limits?: Ui1Limits },
  choiceNotes = false,
): AnswerForm {
  const form = baseForm(payload, forms);
  // Client API v2 takes a plain written answer on every answerable message,
  // including one with a custom screen, so it is always offered.
  if (choiceNotes && form.kind === 'choices' && !form.notShown && !isFyi(payload) && form.choices.some((c) => c.kind === 'value')) {
    const values = form.choices.filter((c) => c.kind === 'value');
    const text = form.choices.find((c) => c.kind === 'text') ?? plainReplyChoice(form.choices);
    return { ...form, choiceNotes: true, choices: [...values, { ...text, label: 'Other', suggested: false }] };
  }
  if (form.kind === 'groups') return choiceNotes ? { ...form, choiceNotes: true } : form;
  if (form.kind === 'ui1') return { ...form, reply: plainReplyChoice([]) };
  if (form.kind === 'choices' && !form.choices.some((c) => c.kind === 'text')) {
    return { ...form, choices: [...form.choices, plainReplyChoice(form.choices)] };
  }
  return form;
}

/** A written reply choice, under an id no action of the message uses. */
function plainReplyChoice(taken: Choice[]): Choice {
  let id = 'reply';
  while (taken.some((c) => c.id === id)) id = `_${id}`;
  return { id, label: 'Reply', kind: 'text', suggested: false };
}

function baseForm(payload: JsonObject, forms?: { enabled: boolean; fileNames: string[]; limits?: Ui1Limits }): AnswerForm {
  if (hasUnknownType(payload)) return UNKNOWN;
  const seen = seenValue(payload);
  if (seen !== null) return { kind: 'seen', value: seen };
  if (!('answer_ui' in payload)) {
    // A message without answer controls takes a plain text reply. One whose
    // screen the Server dropped says so.
    return plainReply('answer_ui_unavailable' in payload);
  }
  const ui = payload.answer_ui;
  const degraded = 'answer_ui_unavailable' in payload;
  if (isObject(ui) && ui.schema === UI1_SCHEMA && forms?.enabled) {
    try {
      validateUi1(ui, forms.fileNames, forms.limits);
      return { kind: 'ui1', doc: ui };
    } catch {
      return degraded ? plainReply(true) : UNKNOWN;
    }
  }
  // Anything this build cannot draw is the placeholder; a screen the Server
  // itself dropped (answer_ui_unavailable) still gets the plain Reply.
  // A custom form this build can draw but has switched off keeps the plain Reply.
  if (isObject(ui) && ui.schema === UI1_SCHEMA && !forms?.enabled) return plainReply(true);
  const cannot = (): AnswerForm => (degraded ? plainReply(true) : UNKNOWN);
  if (isObject(ui) && ui.schema === GROUPS_SCHEMA) {
    const groups = choiceGroups(ui);
    return groups ? { kind: 'groups', groups } : cannot();
  }
  if (!isObject(ui) || ui.schema !== ACTIONS_SCHEMA || !Array.isArray(ui.actions)) {
    return cannot();
  }
  const suggestedValue = isObject(payload.default) ? payload.default.value : undefined;
  const choices = actionChoices(ui.actions, suggestedValue);
  if (!choices || choices.length === 0) return cannot();
  return degraded ? { kind: 'choices', choices, notShown: true } : { kind: 'choices', choices };
}

/** The choices of one actions/1 action list, or null when one cannot be read. */
function actionChoices(actions: Json[], suggestedValue: Json | undefined): Choice[] | null {
  const choices: Choice[] = [];
  const seenIds = new Set<string>();
  for (const a of actions) {
    if (!isObject(a)) return null;
    const id = str(a.id);
    const label = str(a.label);
    if (!id || !label || seenIds.has(id)) return null;
    seenIds.add(id);
    if (a.kind === 'value' && 'value' in a) {
      choices.push({
        id,
        label,
        kind: 'value',
        value: a.value as Json,
        description: str(a.description) ?? str(a.detail),
        suggested: suggestedValue !== undefined && sameJson(a.value as Json, suggestedValue as Json),
      });
    } else if (a.kind === 'text') {
      choices.push({ id, label, kind: 'text', description: str(a.description), suggested: false });
    } else {
      return null;
    }
  }
  return choices;
}

/** A grouped request's questions. A group with choices ends with its Other,
 * as a single question does; a group that is only a written answer keeps its label. */
function choiceGroups(ui: JsonObject): ChoiceGroup[] | null {
  if (!Array.isArray(ui.groups) || ui.groups.length === 0) return null;
  const groups: ChoiceGroup[] = [];
  for (const g of ui.groups) {
    if (!isObject(g) || !Array.isArray(g.actions)) return null;
    const id = str(g.id);
    const question = str(g.question);
    const choices = actionChoices(g.actions, undefined);
    if (!id || !question || !choices || choices.length === 0 || groups.some((x) => x.id === id)) return null;
    const values = choices.filter((c) => c.kind === 'value');
    const text = choices.find((c) => c.kind === 'text');
    groups.push({
      id,
      question,
      choices: values.length === 0 ? choices : [...values, { ...(text ?? { id: 'harklight:other', kind: 'text', suggested: false }), label: 'Other', suggested: false }],
    });
  }
  return groups;
}

export { sameJson } from './json';

/**
 * The five message types of the design. The wire has `message_type` (request
 * or fyi) and `message_kind` (blocker or success). A request asks for an
 * answer; a blocker request is an error. A read-only message is information,
 * a success is done and a blocker is a warning.
 */
export function isFyi(payload: JsonObject): boolean {
  return payload.message_type === 'fyi' || (payload.message_type !== 'request' && seenValue(payload) !== null);
}

/** An FYI the agent keeps updating. The Server's own test: it has `progress`, readable or not. */
export function isProgress(payload: JsonObject): boolean {
  return payload.message_type === 'fyi' && 'progress' in payload;
}

/** The person has viewed this item (Seen), as the Server syncs it across their clients.
 * Distinct from Acknowledged, which is the checkmark action agents are told about. */
export function personSeen(m: HeldMessage): boolean {
  return m.v2?.viewed === true;
}

export function progressDismissed(m: HeldMessage | undefined): boolean {
  return !!m && isProgress(m.payload) && m.v2?.progressDismissed === true;
}

const INTERNET_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

/** Progress that has reached 100, readable by the iPhone app's rules. Anything else is not finished. */
export function progressFinished(payload: JsonObject): boolean {
  // A number the parser kept as text (100.0, 1e2) is still that number.
  const number = (v: unknown) => (v instanceof RawNumber ? Number(v.text) : typeof v === 'number' ? v : NaN);
  const noteOk = (v: Json | undefined) => v === undefined || v === null || typeof v === 'string';
  const p = payload.progress;
  if (!isObject(p) || number(p.percent) !== 100 || typeof p.stage !== 'string' || !noteOk(p.note)) return false;
  if (typeof p.updated_at !== 'string' || !INTERNET_DATE_TIME.test(p.updated_at) || Number.isNaN(Date.parse(p.updated_at))) return false;
  if (!Array.isArray(p.segments)) return false;
  let total = 0;
  for (const v of p.segments) {
    const width = isObject(v) ? number(v.width) : NaN;
    if (!isObject(v) || typeof v.stage !== 'string' || !(width >= 0 && width <= 100) || !noteOk(v.note)) return false;
    total += width;
  }
  return Math.abs(total - 100) < 0.000001;
}

/**
 * A Seen answer ends the item, and the Server then refuses the agent's
 * updates. Progress that offers Seen and is not finished is marked Seen
 * without one.
 */
export function seenKeepsOpen(m: { payload: JsonObject; terminal: unknown; v2?: HeldMessage['v2'] }): boolean {
  return !m.terminal && (m.v2?.shared?.answer_policy === null || (isProgress(m.payload) && seenValue(m.payload) !== null && !progressFinished(m.payload)));
}

/**
 * The person marked this FYI Seen. One that offers Seen needs that answer, so
 * opening it never counts; Progress also counts the item's own mark, which is
 * how it is marked while unfinished, and so does one that offers no Seen. The
 * mark still counts once the FYI closes or expires, but not if it was retracted
 * or answered some other way.
 */
export function fyiSeen(m: HeldMessage): boolean {
  if (m.terminal?.outcome?.kind === 'seen') return true;
  const t = m.terminal;
  if (t && (t.retracted || (t.state !== 'cleared' && t.state !== 'expired'))) return false;
  return !!m.v2?.seen && (m.v2?.shared?.answer_policy === null || seenValue(m.payload) === null || isProgress(m.payload));
}

/** Progress the person has marked Seen without ending it, finished since or not: nothing is left to mark. */
export function seenWithoutAnswer(m: HeldMessage): boolean {
  return !m.terminal && (m.v2?.shared?.answer_policy === null || (isProgress(m.payload) && seenValue(m.payload) !== null)) && !!m.v2?.seen;
}

/** A message_type this build does not know (it knows request and fyi). */
export function hasUnknownType(payload: JsonObject): boolean {
  const t = payload.message_type;
  return t !== undefined && t !== null && t !== 'request' && t !== 'fyi';
}

export function messageType(payload: JsonObject): MessageType {
  if (hasUnknownType(payload)) return 'unknown';
  const kind = payload.message_kind;
  if (isFyi(payload)) {
    if (kind === 'success') return 'done';
    if (kind === 'blocker') return 'warn';
    return 'info';
  }
  if (kind === 'blocker') return 'error';
  return 'request';
}

export const TYPE_ICON: Record<MessageType, string> = {
  request: 'request',
  info: 'info',
  done: 'done',
  warn: 'warn',
  error: 'error',
  unknown: 'info',
};

/** The sender's display name, else the short form of its id. */
export function isProcessNotice(m: Pick<HeldMessage, 'payload'>): boolean {
  return m.payload.sender_kind === 'process';
}

/** Chat is closed once the Server says so, or its close time has passed. */
export function chatTimedOut(m: HeldMessage | undefined, now: number = Date.now()): boolean {
  const v = m?.v2;
  return v?.chatClosed === true || (v?.chatClosesAt !== undefined && now >= v.chatClosesAt);
}

/** The next moment Chat closes on its own clock, if it is still to come. */
export function chatClosesIn(m: HeldMessage | undefined, now: number = Date.now()): number | null {
  const v = m?.v2;
  if (!v || v.chatClosed === true || v.chatClosesAt === undefined || now >= v.chatClosesAt) return null;
  return v.chatClosesAt - now;
}

export function canReplyToChat(m: HeldMessage | undefined): boolean {
  return !!m?.chat && !isProcessNotice(m) && m.v2?.shared?.chat_writable !== false;
}

/** Where a person starts or retries a send: also closed once the close time has passed. A send already under way is the Server's to refuse. */
export function canStartChatSend(m: HeldMessage | undefined): boolean {
  return canReplyToChat(m) && !chatTimedOut(m) && !retractedOnAgentExit(m);
}

export function senderLabel(m: { sender_id: string; payload: JsonObject }): string {
  const name = str(m.payload.display_name);
  if (name) return name;
  const id = m.sender_id;
  const afterColon = id.slice(id.lastIndexOf(':') + 1);
  const afterSlash = afterColon.slice(afterColon.lastIndexOf('/') + 1);
  return afterSlash || id;
}

/**
 * The ' · via <connection>' that follows a sender label: empty without a via
 * (an older Server) or when the label already names the connection.
 */
export function viaSuffix(label: string, via: { label: string } | undefined | null): string {
  if (!via) return '';
  if (label.trim().toLowerCase() === via.label.trim().toLowerCase()) return '';
  return ` · via ${via.label}`;
}

export function initials(label: string): string {
  const words = label.split(/[^\p{L}]+/u).filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export function title(m: HeldMessage): string {
  return str(m.payload.title) ?? 'Message';
}

export function body(m: HeldMessage): string {
  return typeof m.payload.body === 'string' ? m.payload.body : '';
}

export function createdAt(m: HeldMessage): number | null {
  return typeof m.payload.created_at === 'number' ? m.payload.created_at : null;
}

export function postedAt(m: HeldMessage): number | null {
  return m.v2?.createdAt ?? createdAt(m);
}

/** Friendly time: today shows the time, then Yesterday, a weekday within a
 * week, else a short date. */
export function friendlyTime(ms: number | null, now: Date = new Date()): string {
  if (ms === null) return '';
  const d = new Date(ms);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((day(now) - day(d)) / 86_400_000);
  if (diffDays === 0) return formatDate(d, { hour: 'numeric', minute: '2-digit' });
  if (diffDays === 1) return 'Yesterday';
  if (diffDays >= 2 && diffDays <= 6) return formatDate(d, { weekday: 'long' });
  return formatDate(d, { dateStyle: 'short' });
}

/**
 * When a Chat message was posted, for its sender line: 'Today, 2:34 PM',
 * 'Yesterday, 2:34 PM', the weekday within the last week, then a short date
 * with the year, always with the time, as the iPhone app does. Browser locale.
 */
export function chatTime(ms: number | null | undefined, now: Date = new Date()): string {
  if (ms == null) return '';
  const d = new Date(ms);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((day(now) - day(d)) / 86_400_000);
  const time = formatDate(d, { hour: 'numeric', minute: '2-digit' });
  if (diffDays === 0) return `Today, ${time}`;
  if (diffDays === 1) return `Yesterday, ${time}`;
  if (diffDays >= 2 && diffDays <= 6) return `${formatDate(d, { weekday: 'long' })}, ${time}`;
  return `${formatDate(d, { month: 'short', day: 'numeric', year: 'numeric' })}, ${time}`;
}

/** Whether the person still owes this message something. */
export function isOpen(m: HeldMessage): boolean {
  return m.terminal === null;
}

/**
 * Messages the person answered or gave No comment go to Replied. A message
 * marked Seen stays in the Inbox list with its check, as the design draws it.
 */
export function belongsToReplied(m: HeldMessage, localAnswered: boolean): boolean {
  if (localAnswered) return true;
  const t = m.terminal;
  if (!t || t.outcome?.kind === 'seen') return false;
  return t.state === 'answered' || t.state === 'no_comment';
}

/** A JSON value as one line of text: a string as itself, anything else as JSON. */
function jsonText(v: Json): string {
  return typeof v === 'string' ? v : stringify(v);
}

export type Priority = 'alarm' | 'urgent' | 'high' | null;

/** Priority comes from the priority view's score, as on the phone. */
export function priorityOf(score: number | null): Exclude<Priority, 'alarm'> {
  if (score === null || !Number.isFinite(score)) return null;
  if (score >= 0.9) return 'urgent';
  if (score >= 0.7) return 'high';
  return null;
}

/** The answered card's line: the Server's outcome text, else the label of the
 * choice this tab sent. */
export function answeredText(m: HeldMessage, localLabel: string | null): string | null {
  const o = m.terminal?.outcome;
  if (!o) return localLabel;
  switch (o.kind) {
    case 'seen':
    case 'no_comment':
      return null;
    case 'reply':
      return o.text || null;
    case 'choice':
      return o.choice?.label ?? localLabel;
    case 'default': {
      if (o.text) return o.text;
      const form = answerForm(m.payload);
      const c = form.kind === 'choices' && o.value !== undefined ? form.choices.find((c) => c.kind === 'value' && sameJson(c.value as Json, o.value as Json)) : undefined;
      return c?.label ?? (o.value !== undefined ? jsonText(o.value) : null);
    }
    case 'groups':
      return o.groups?.map((g) => answeredText({ ...m, terminal: { ...m.terminal!, outcome: g.answer } }, null)).filter((t) => t).join(' · ') || localLabel;
    case 'result':
      // A custom form's result is the sender's template filled in, not what
      // the person picked; the answered card shows the kept submission or
      // just Answered, never the raw value.
      return localLabel;
  }
}
