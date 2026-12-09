import { UPDATE_PLACEHOLDER_TEXT } from '../state/message';

/**
 * Stands in for a message, answer format or conversation entry this build does
 * not recognise. The button reloads the page, which fetches the current bundle.
 */
export function UpdatePlaceholder() {
  return (
    <div class="update-placeholder" data-testid="update-placeholder">
      <p class="msg-note">{UPDATE_PLACEHOLDER_TEXT}</p>
      <button type="button" class="tool tool--inline" onClick={() => window.location.reload()}>
        Update
      </button>
    </div>
  );
}
