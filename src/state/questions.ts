import { rows } from './inbox';
import { answerForm, isFyi, isProgress } from './message';
import type { State } from './store';

/** Waiting questions inherit the Server's normal priority projection; this
 * page never substitutes posting order or mixes in FYIs and task history. */
export function waitingQuestions(state: State) {
  const seen = new Set<string>();
  const ranked = state.view?.listItems
    ? state.view.listItems.flatMap(item => {
      const message = item.kind === 'message' ? state.messages.get(item.key) : undefined;
      return message ? [{ key: item.key, message }] : [];
    })
    : rows(state, 'inbox', false);
  return ranked.filter(({ key, message }) => {
    if (seen.has(key)) return false;
    seen.add(key);
    return !message.terminal && message.v2?.shared?.can_answer !== false &&
      !isFyi(message.payload) && !isProgress(message.payload) &&
      answerForm(message.payload).kind !== 'seen';
  });
}
