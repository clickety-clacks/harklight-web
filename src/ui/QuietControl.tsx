import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { BURIED_LABEL, MARKED_LABEL, type ImportanceLine, type ImportanceMark } from '../state/importance';

export type MarkWrite = ImportanceMark | 'none';

/** The words on a priority or metadata line: the control, or the mark and its Undo. */
export function ImportanceWords(p: {
  value: ImportanceLine;
  /** What the control here sets. */
  offer: ImportanceMark;
  /** For the mark's words, so a row's name can include them. */
  markedId?: string;
  disabled: boolean;
  onMark: (mark: MarkWrite) => void;
}) {
  const { line, write } = p.value;
  const button = (text: string, mark: MarkWrite) => (
    // While sending it stays focusable, so a keyboard tap does not drop focus to the page.
    <button type="button" class="quiet-control" disabled={p.disabled} aria-disabled={write === 'sending' || undefined}
      onClick={() => { if (write !== 'sending') p.onMark(mark); }}>{text}</button>
  );
  return (
    <>
      {line === 'offer' ? button(p.offer === 'buried' ? BURIED_LABEL : 'Not pressing', p.offer)
        : <><span id={p.markedId}>{MARKED_LABEL[line]}</span> · {button('Undo', 'none')}</>}
      {write === 'failed' && <span role="status"> · Couldn’t save. Try again.</span>}
    </>
  );
}

/**
 * A list row that opens on a click and can also hold a control of its own: a
 * button cannot sit inside a button, so the row's button lies under its words
 * and the control sits above it.
 */
export function RowShell({ split, button, children, label }: {
  split: boolean;
  button: ButtonHTMLAttributes & Record<string, unknown>;
  /** Ids of the elements that name the row's button. */
  label: string;
  children: ComponentChildren;
}) {
  if (!split) return <button type="button" {...button}>{children}</button>;
  const { class: cls, 'data-testid': testid, ...rest } = button;
  return (
    <div class={`${cls as string} row-holder`} data-testid={testid as string | undefined}>
      <button type="button" class="row-hit" aria-labelledby={rest['aria-label'] ? undefined : label} {...rest} />
      {children}
    </div>
  );
}
