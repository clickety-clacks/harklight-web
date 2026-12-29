import type { ClientSession } from '../client';
import type { HeldMessage, Json } from '../state/types';
import type { AnswerChoice } from './Detail';

/** Ordinary detail and the waiting-questions page use the same item write. */
export function answerMessage(session: ClientSession, message: HeldMessage, answer: AnswerChoice): Promise<void> {
  if (answer.kind === 'no_comment') {
    for (const file of answer.files ?? []) session.discardFile?.(file.id);
    return session.noComment(message);
  }
  if (answer.kind === 'value') return session.answer(message, answer.choice.value as Json, answer.choice.label, { control: answer.choice.id, note: answer.note, files: answer.files, fileIds: answer.fileIds });
  if (answer.kind === 'groups') return session.answer(message, null, answer.summary, { files: answer.files, fileIds: answer.fileIds, control: 'groups', groups: answer.answers, draft: answer.draft });
  if (answer.kind === 'ui1') return session.answer(message, answer.answer as Json, answer.summary, { files: answer.files, fileIds: answer.fileIds, control: 'form', draft: answer.draft });
  return session.answer(message, answer.text, answer.text, { control: answer.choice.id, text: answer.text, files: answer.files, fileIds: answer.fileIds });
}
