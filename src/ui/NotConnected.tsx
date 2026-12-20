/** Nothing answered when the page opened, so there is no account to show yet. */
export function NotConnected() {
  return (
    <div class="page">
      <main class="page-main notice-page">
        <h1 class="page-title">Harklight could not connect</h1>
        <button type="button" class="btn" onClick={() => location.reload()}>
          Try again
        </button>
      </main>
    </div>
  );
}
