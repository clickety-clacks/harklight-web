import type { ClientSession } from '../client';
import type { HeldMessage, Json } from '../state/types';
import type { AnswerChoice } from './Detail';

/** Ordinary detail and the waiting-questions page use the same item write. */
export function answerMessage(session: ClientSession, message: HeldMessage, answer: AnswerChoice): Promise<void> {
  if (answer.kind === 'no_comment') return session.noComment(message);
  if (answer.kind === 'value') return session.answer(message, answer.choice.value as Json, answer.choice.label, { control: answer.choice.id, note: answer.note });
  if (answer.kind === 'groups') return session.answer(message, null, answer.summary, { control: 'groups', groups: answer.answers, draft: answer.draft });
  if (answer.kind === 'ui1') return session.answer(message, answer.answer as Json, answer.summary, { control: 'form', draft: answer.draft });
  return session.answer(message, answer.text, answer.text, { control: answer.choice.id, text: answer.text });
}
