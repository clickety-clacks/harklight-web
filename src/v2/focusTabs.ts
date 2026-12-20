import type { Show } from './show';

// Browser tabs share one cookie and one Server reporter. The newest foreground
// tab takes ownership. A Web Lock spans the PUT, including an ownership change.
// Tabs on different accounts have different cookies and reporters, so each
// account has its own records.
const names = (account: string | null) => {
  const channel = `harklight.browser-focus${account ? `.account.${account}` : ''}`;
  return {
    channel, owner: `${channel}.owner`, event: `${channel}.event`, writeLock: `${channel}.write`,
    showLock: `${channel}.show`, opened: `${channel}.opened`, handled: `${channel}.handled`,
  };
};

export type OfferedShow = { show: Show; acceptedAt: number };
type Notice = { owner: string } | { disabled: true } | OfferedShow | { handled: string } | { opened: number };

export class FocusTabs {
  private channel?: BroadcastChannel;
  private owner?: string;
  private claimId?: string;
  private pendingShow?: OfferedShow;
  private handled = new Set<string>();
  private openedAt = 0;
  private closed = false;

  private keys: ReturnType<typeof names>;

  constructor(private disable: () => void, private onShow: (offer: OfferedShow) => void = () => {}, account: string | null = null) {
    this.keys = names(account);
    try {
      if (typeof window.BroadcastChannel === 'function') this.channel = new BroadcastChannel(this.keys.channel);
    } catch {
      // Fall back to storage events when the browser refuses the channel.
    }
    if (this.channel) this.channel.onmessage = (event: MessageEvent<Notice>) => this.receive(event.data);
    else window.addEventListener('storage', this.storageChanged);
  }

  claim(): void {
    const claim = `${(performance.timeOrigin + performance.now()).toFixed(3)}:${crypto.randomUUID()}`;
    this.claimId = this.owner = claim;
    // A synchronous read at send time also covers a claim whose notification
    // is still queued in the receiving tab.
    try {
      localStorage.setItem(this.keys.owner, claim);
    } catch {
      // BroadcastChannel still works with storage disabled.
    }
    this.publish({ owner: claim });
    if (this.pendingShow) this.onShow(this.pendingShow);
  }

  owns(): boolean {
    if (!this.claimId) return false;
    let owner = this.owner;
    try {
      owner = localStorage.getItem(this.keys.owner) ?? owner;
    } catch {
      if (!this.channel) return false;
    }
    return owner === this.claimId;
  }

  async write(send: () => Promise<void>): Promise<boolean | undefined> {
    // Focus is optional on origins/browsers without Web Locks. Sending there
    // could race another tab's PUT since the Server reporter is shared.
    return navigator.locks?.request(this.keys.writeLock, async () => {
      if (!this.owns()) return false;
      await send();
      return true;
    });
  }

  /** Only opaque handled IDs are kept; Show frames themselves are never persisted/replayed. */
  private wasHandled(id: string): boolean {
    try {
      for (const value of JSON.parse(localStorage.getItem(this.keys.handled) ?? '[]')) this.handled.add(value);
    } catch { /* The channel keeps live tabs in sync when storage is unavailable. */ }
    return this.handled.has(id);
  }

  opened(): void {
    this.openedAt = Date.now();
    try { localStorage.setItem(this.keys.opened, String(this.openedAt)); } catch { /* Channel fallback. */ }
    this.publish({ opened: this.openedAt });
  }

  canShow(offer: OfferedShow): boolean {
    let opened = this.openedAt;
    try { opened = Math.max(opened, Number(localStorage.getItem(this.keys.opened)) || 0); } catch { /* Channel fallback. */ }
    return this.owns() && opened <= offer.acceptedAt && !this.wasHandled(offer.show.show_id);
  }

  show(show: Show): void {
    const offer = { show, acceptedAt: Date.now() - show.held_ms };
    this.receive(offer);
    this.publish(offer);
  }

  /** A separate lock: this can be entered from a Focus PUT response without locking that PUT again. */
  async showOnce(offer: OfferedShow, ready: () => boolean, navigate: () => void): Promise<void> {
    await navigator.locks?.request(this.keys.showLock, () => {
      if (!ready() || !this.canShow(offer)) return;
      const id = offer.show.show_id;
      this.handled.add(id);
      try { localStorage.setItem(this.keys.handled, JSON.stringify([...this.handled])); } catch { /* Channel fallback. */ }
      this.publish({ handled: id });
      if (this.pendingShow?.show.show_id === id) this.pendingShow = undefined;
      navigate();
    });
  }

  unsupported(): void {
    this.publish({ disabled: true });
  }

  close(): void {
    this.closed = true;
    this.claimId = undefined;
    this.channel?.close();
    window.removeEventListener('storage', this.storageChanged);
  }

  private receive(notice: Notice): void {
    if ('disabled' in notice) this.disable();
    else if ('handled' in notice) {
      this.handled.add(notice.handled);
      if (this.pendingShow?.show.show_id === notice.handled) this.pendingShow = undefined;
    } else if ('opened' in notice) this.openedAt = Math.max(this.openedAt, notice.opened);
    else if ('show' in notice) {
      if (!this.pendingShow || this.pendingShow.acceptedAt <= notice.acceptedAt) this.pendingShow = notice;
      if (this.canShow(notice)) this.onShow(notice);
    } else if (!this.owner || notice.owner > this.owner) {
      this.owner = notice.owner;
      if (this.pendingShow) this.publish(this.pendingShow);
    }
  }

  private publish(notice: Notice): void {
    // A closed tab group (the session ended or Focus was paused) announces nothing;
    // posting to its closed channel would throw out of whatever opened a message.
    if (this.closed) return;
    if (this.channel) {
      this.channel.postMessage(notice);
    } else {
      try {
        localStorage.setItem(this.keys.event, JSON.stringify(notice));
        localStorage.removeItem(this.keys.event);
      } catch {
        // No shared owner can be announced when storage is unavailable.
      }
    }
  }

  private storageChanged = (event: StorageEvent): void => {
    if (event.key !== this.keys.event || !event.newValue) return;
    try {
      this.receive(JSON.parse(event.newValue));
    } catch {
      // Ignore an unrelated or malformed storage value.
    }
  };
}
