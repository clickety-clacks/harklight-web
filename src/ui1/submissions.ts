// What the person submitted on a custom answer form (attention-client.ui/1),
// kept in this browser once the Server accepts it, as the iPhone app keeps it
// on the answering device. A form's result is computed from the sender's
// template and cannot be read back into the actions that made it, so this
// record is the only way to show what was picked after a reload.

import type { HeldMessage } from '../state/types';
import { actionTextKey, draftFromSelections, inputsOf, noteOf, type Draft } from './form';

const STORAGE_KEY = 'harklight.ui1-submissions';

type Records = Record<string, Draft>;

const recordKey = (itemId: string, revision: number) => `${itemId}\u0000${revision}`;

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Each account keeps its own records. */
const storageKey = (account: string | null) => (account ? `${STORAGE_KEY}.${account}` : STORAGE_KEY);

function readAll(account: string | null): Records {
  try {
    const raw = storage()?.getItem(storageKey(account));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Records) : {};
  } catch {
    return {};
  }
}

/** Only what the form's inputs answered: picked actions, the picked text
 * action's words, a picked value action's note, text inputs and points. */
function trimmed(doc: Record<string, unknown>, draft: Draft): Draft {
  const out: Draft = { selected: {}, actionText: {}, text: {}, points: {} };
  for (const input of inputsOf(doc)) {
    if (input.kind === 'response') {
      const id = draft.selected[input.id];
      if (id === undefined) continue;
      out.selected[input.id] = id;
      const k = actionTextKey(input.id, id);
      if (draft.actionText[k] !== undefined) out.actionText[k] = draft.actionText[k];
      const note = noteOf(input, draft);
      if (note) out.notes = { ...out.notes, [input.id]: note };
    } else if (input.kind === 'text') {
      if (draft.text[input.id] !== undefined) out.text[input.id] = draft.text[input.id];
    } else if (draft.points[input.id]) {
      out.points[input.id] = draft.points[input.id];
    }
  }
  return out;
}

/** Keep an accepted submission for an item's request revision. Storage that
 * is full or unavailable keeps nothing; the answered card then says Answered. */
export function keepSubmission(itemId: string, revision: number, doc: Record<string, unknown>, draft: Draft, account: string | null = null): void {
  const s = storage();
  if (!s) return;
  try {
    const all = readAll(account);
    all[recordKey(itemId, revision)] = trimmed(doc, draft);
    s.setItem(storageKey(account), JSON.stringify(all));
  } catch {
    // Nothing kept.
  }
}

/** The item's custom form document, when it has one. It was checked when it
 * was drawn and answered. */
export function ui1Doc(m: HeldMessage): Record<string, unknown> | null {
  const doc = m.payload.answer_ui as Record<string, unknown> | undefined;
  return doc?.schema === 'attention-client.ui/1' && Array.isArray(doc.inputs) ? doc : null;
}

/**
 * What the person submitted on this item's form, for its answered revision:
 * the selections the Server serves with the answer, else the record this
 * browser kept, else null (the card then says Answered). Selections that do
 * not match the form fall through the same way, never to the raw result.
 */
export function submittedDraft(m: HeldMessage, doc: Record<string, unknown>, account: string | null = null): Draft | null {
  const served = m.terminal?.selections ? draftFromSelections(doc, m.terminal.selections) : null;
  return served ?? readAll(account)[recordKey(m.message_id, m.revision)] ?? null;
}
