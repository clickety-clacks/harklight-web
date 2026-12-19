import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { BURIED_LABEL, MARKED_LABEL, type ImportanceMark } from '../state/importance';

export type MarkWrite = ImportanceMark | 'none';

/** The words on a priority or metadata line: the control, or the mark and its Undo. */
export function ImportanceWords(p: {
  line: ImportanceMark | 'offer';
  /** What the control here sets. */
  offer: ImportanceMark;
  disabled: boolean;
  onMark: (mark: MarkWrite) => void;
}) {
  const button = (text: string, mark: MarkWrite) => (
    <button type="button" class="quiet-control" disabled={p.disabled} onClick={() => p.onMark(mark)}>{text}</button>
  );
  if (p.line === 'offer') return button(p.offer === 'buried' ? BURIED_LABEL : 'Not pressing', p.offer);
  return <>{MARKED_LABEL[p.line]} · {button('Undo', 'none')}</>;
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
