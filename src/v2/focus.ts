import { FocusTabs, type OfferedShow } from './focusTabs';
import { readShow, type Show } from './show';
import { ApiError, call, type ApiDeps } from './http';

export type FocusScreen =
  | { screen: 'inbox' | 'settings' }
  | { screen: 'message'; item_id: string }
  | { screen: 'chat'; item_id: string; visible_entry_id?: string };

type FocusReport = FocusScreen | { screen: 'not_in_front' | 'signed_out' };

const DEBOUNCE_MS = 1_000;
const REFRESH_MS = 60_000;
const REQUEST_TIMEOUT_MS = 5_000;
const SIGN_OUT_TIMEOUT_MS = 1_000;

export function browserDeviceName(ua: string): string {
  const browsers: [RegExp, string][] = [
    [/Edg(?:A|iOS)?\//, 'Edge'],
    [/OPR\/|Opera\//, 'Opera'],
    [/Firefox\/|FxiOS\//, 'Firefox'],
    [/Chrome\/|CriOS\//, 'Chrome'],
    [/Safari\//, 'Safari'],
  ];
  const systems: [RegExp, string][] = [
    [/iPhone|iPad|iPod/, 'iOS'],
    [/Android/, 'Android'],
    [/Windows/, 'Windows'],
    [/CrOS/, 'ChromeOS'],
    [/Macintosh|Mac OS X/, 'macOS'],
    [/Linux/, 'Linux'],
  ];
  const browser = browsers.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Browser';
  const os = systems.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Unknown OS';
  return `Web, ${browser} on ${os}`;
}

/** One reporter for the lifetime of the tab's signed-in session. */
export class FocusReporter {
  private current?: FocusScreen;
  private pending?: FocusReport;
  private inFlight?: Promise<void>;
  private controller?: AbortController;
  private debounce?: ReturnType<typeof setTimeout>;
  private refresh?: ReturnType<typeof setInterval>;
  private closed = false;
  private openGeneration = 0;
  private tabs: FocusTabs;

  constructor(private api: Pick<ApiDeps, 'base' | 'fetch' | 'log'>, private deviceName: string,
    private prepareShow?: (show: Show, owns: () => boolean) => Promise<(() => void) | undefined>,
    account: string | null = null) {
    this.tabs = new FocusTabs(() => this.dispose(), (offer) => void this.openShow(offer), account);
    document.addEventListener('visibilitychange', this.visibilityChanged);
    window.addEventListener('focus', this.foreground);
  }

  opened(): void { this.openGeneration++; this.tabs.opened(); }

  receiveShow(show: Show): void {
    if (!this.closed) this.tabs.show(show);
  }

  private async openShow(offer: OfferedShow): Promise<void> {
    const generation = this.openGeneration;
    const owns = () => generation === this.openGeneration && !this.closed && document.visibilityState === 'visible' && document.hasFocus() && this.tabs.canShow(offer);
    if (!owns() || !this.prepareShow) return;
    const navigate = await this.prepareShow(offer.show, owns);
    if (navigate) await this.tabs.showOnce(offer, owns, navigate);
  }

  update(report: FocusScreen): void {
    if (this.closed) return;
    const previous = this.current;
    const sameScreen = previous?.screen === report.screen;
    if (sameScreen &&
        ('item_id' in previous ? previous.item_id : undefined) === ('item_id' in report ? report.item_id : undefined) &&
        ('visible_entry_id' in previous ? previous.visible_entry_id : undefined) ===
          ('visible_entry_id' in report ? report.visible_entry_id : undefined)) return;
    this.current = report;
    if (!previous) {
      this.foreground();
    } else if (document.visibilityState === 'visible' && this.tabs.owns()) {
      this.clearDebounce();
      if (sameScreen) {
        this.pending = undefined;
        this.debounce = setTimeout(() => {
          this.debounce = undefined;
          void this.offer(report);
        }, DEBOUNCE_MS);
      } else {
        void this.offer(report);
      }
    }
  }

  private visibilityChanged = (): void => {
    if (document.visibilityState === 'visible') {
      this.foreground();
      return;
    }
    this.clearDebounce();
    clearInterval(this.refresh);
    if (!this.closed && this.current && this.tabs.owns()) {
      void this.offer({ screen: 'not_in_front' });
    }
  };

  private foreground = (): void => {
    if (this.closed || !this.current || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    this.tabs.claim();
    this.clearDebounce();
    clearInterval(this.refresh);
    void this.offer(this.current);
    this.refresh = setInterval(() => {
      if (document.visibilityState === 'visible' && this.tabs.owns() && this.debounce === undefined && this.current) {
        void this.offer(this.current);
      }
    }, REFRESH_MS);
  };

  private offer(report: FocusReport): Promise<void> {
    this.pending = report;
    return this.flush() ?? Promise.resolve();
  }

  private flush(): Promise<void> | undefined {
    if (this.inFlight || !this.pending) return this.inFlight;
    if (!this.tabs.owns()) {
      this.pending = undefined;
      return;
    }
    this.inFlight = this.tabs.write(async () => {
      const report = this.pending;
      this.pending = undefined;
      if (report) await this.send(report);
    }).then((sent) => {
      if (!sent) this.pending = undefined;
    }).catch(() => {
      this.pending = undefined;
    }).finally(() => {
      this.inFlight = undefined;
      if (!this.tabs.owns()) this.pending = undefined;
      return this.flush();
    });
    return this.inFlight;
  }

  private async send(report: FocusReport): Promise<void> {
    // A held response can spend time in flight after the Server writes held_ms.
    const generation = this.openGeneration;
    const controller = new AbortController();
    this.controller = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await call(this.api, '/devices/me/focus', {
        op: 'focus',
        method: 'PUT',
        json: { ...report, ttl_s: 120, ...(report.screen === 'signed_out' ? {} : { device_name: this.deviceName }) },
        signal: controller.signal,
      });
      const show = readShow((response.body as { show?: unknown } | null)?.show);
      if (show && generation === this.openGeneration) this.receiveShow(show);
    } catch (error) {
      // The transport logged the error. Older Servers may forbid the route.
      if (error instanceof ApiError && [403, 404, 405].includes(error.status)) {
        if (!this.closed) this.tabs.unsupported();
        this.dispose();
      }
    } finally {
      clearTimeout(timeout);
      this.controller = undefined;
    }
  }

  private clearDebounce(): void {
    clearTimeout(this.debounce);
    this.debounce = undefined;
  }

  private stopUpdates(): void {
    this.closed = true;
    document.removeEventListener('visibilitychange', this.visibilityChanged);
    window.removeEventListener('focus', this.foreground);
    this.clearDebounce();
    clearInterval(this.refresh);
  }

  dispose(): void {
    this.stopUpdates();
    this.pending = undefined;
    this.tabs.close();
    this.controller?.abort();
  }

  signOut(): Promise<void> {
    return this.leave('signed_out');
  }

  /** The last report: signed out, or this tab now shows another account. */
  async leave(screen: 'signed_out' | 'not_in_front'): Promise<void> {
    if (this.closed) return;
    this.stopUpdates();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<void>((resolve) => { timer = setTimeout(resolve, SIGN_OUT_TIMEOUT_MS); });
    try {
      await Promise.race([this.offer({ screen }), deadline]);
    } finally {
      clearTimeout(timer);
      this.dispose();
    }
  }
}
