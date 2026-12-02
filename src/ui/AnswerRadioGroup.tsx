import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

/** The answer cards contain optional editors and retry controls. Keep those
 * controls outside the radio tab sequence while arrows select only the draft. */
export function AnswerRadioGroup(p: { label: string; children: ComponentChildren }) {
  const group = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const radios = [...(group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)') ?? [])];
    const entry = radios.find((radio) => radio.getAttribute('aria-checked') === 'true') ?? radios[0];
    for (const radio of radios) radio.tabIndex = radio === entry ? 0 : -1;
    // Reply's editor takes focus on pointer selection; arrow navigation keeps
    // focus on the radio so the next arrow still navigates the group.
    pendingFocus.current?.focus();
    pendingFocus.current = null;
  });
  return <div class="choices" ref={group} role="radiogroup" aria-label={p.label} onKeyDown={(event) => {
    const radios = [...(group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)') ?? [])];
    const index = radios.indexOf(event.target as HTMLButtonElement);
    if (index < 0) return; // Arrow keys inside an editor remain editing keys.
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const select = event.key === ' ' || event.key === 'Enter';
    if (!step && !select) return;
    event.preventDefault();
    const next = radios[(index + step + radios.length) % radios.length];
    pendingFocus.current = next.getAttribute('aria-checked') === 'true' ? null : next;
    next.click();
    next.focus();
  }}>{p.children}</div>;
}
