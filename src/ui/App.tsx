import { ThreadList, threadMembers, type ThreadScope } from './ThreadList';
import { DownloadBytes } from './FileRow';
import { InlineFiles } from './PlacedBody';
import heronNavy from '../brand/heron-navy.svg?no-inline';
import heronMist from '../brand/heron-mist.svg?no-inline';
import type { ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AccountContext, withAccount, type Accounts } from '../accounts';
import { accountAgentSetup, integratedAgentSetup, type Config } from '../config';
import type { NotificationOpenResult } from '../v2/browserPush';
import { ConnectAgentPage } from './ConnectAgentPage';
import type { ClientSession, ShowDestination } from '../client';
import { listContext, rowImportance, viewImportance, type OpenContext } from '../state/importance';
import { markOf } from '../v2/model';
import type { Priority } from '../state/message';
import type { MarkWrite } from './QuietControl';
import { doneThreads, onTab, entries as entriesFor, messageRows, type ListOrder, type ReplyRow, type Tab } from '../state/inbox';
import { answerForm, canStartChatSend, chatClosesIn, personSeen, progressDismissed, isProcessNotice, seenKeepsOpen, seenWithoutAnswer, senderLabel } from '../state/message';
import { chatOpen, hasUnread, type State, type Store } from '../state/store';
import type { WireFile } from '../state/types';
import { imageUrlFor } from './images';
import { Chat, SavedConversation, type ChatDraft } from './Chat';
import { Detail, type AnswerChoice, type ChoiceDraftMemory } from './Detail';
import { answerMessage } from './answerMessage';
import { QuestionsPage, questionsMemory, type QuestionsMemory } from './QuestionsPage';
import { FyiList, FyiSummary, createFyiSelector, type FyiListMemory } from './FyiList';
import { DismissProgress } from './DismissProgress';
import { ProgressPage, ProgressSummary } from './ProgressPage';
import { createBarSelector } from '../state/progress';
import { useEvent } from './listHooks';
import { InboxList } from './InboxList';
import { MessageSearch } from './MessageSearch';
import { fetchWebSettings, Settings } from './Settings';
import { FirstAgentDialog } from './FirstAgentDialog';
import { NameAccountDialog } from './NameAccountDialog';
import { popOut, pushIn } from './motion';

export type Layout = 'wide' | 'medium' | 'phone';

/**
 * Chat is a side panel whenever there is room for it beside the message
 * without squeezing either, and a modal over the message when there isn't.
 * Room means the list, a message column that still reads comfortably (its
 * choice cards and form scenes) and the chat panel, at the accepted design's
 * sizes. 'wide' is that layout.
 */
export const LIST_WIDTH = 340;
export const MESSAGE_MIN = 420;
export const CHAT_PANEL_WIDTH = 340;
export const WIDE_MIN = LIST_WIDTH + MESSAGE_MIN + CHAT_PANEL_WIDTH;
export const MEDIUM_MIN = 720;

export function layoutFor(width: number): Layout {
  if (width >= WIDE_MIN) return 'wide';
  if (width >= MEDIUM_MIN) return 'medium';
  return 'phone';
}

function useStore(store: Store): State {
  const [state, setState] = useState(store.state);
  useEffect(() => {
    const off = store.subscribe(() => setState(store.state));
    // Catch anything that changed between the first render and subscribing.
    setState(store.state);
    return off;
  }, [store]);
  return state;
}

function useLayout(): Layout {
  const [layout, setLayout] = useState(() => layoutFor(window.innerWidth));
  useEffect(() => {
    const on = () => setLayout(layoutFor(window.innerWidth));
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return layout;
}

type Page = 'inbox' | 'settings' | 'connect-agent';

interface HistoryPane {
  search?: boolean;
  threadScope?: ThreadScope;
  threadSelection?: string | null;
  questions?: boolean;
  shown?: boolean;
  selected?: string | null;
  chat?: boolean;
  viaReply?: boolean;
  replyTarget?: string;
  fyi?: boolean;
  tab?: Tab;
  opened?: boolean;
  /** Steps to the FYI list, including any Chat steps that no longer show Chat. */
  fyiBack?: number;
  /** The Progress page, or a bar opened from it. */
  progress?: boolean;
  progressBack?: number;
}

function pageFromPath(path: string): Page {
  if (path === '/connect-agent') return 'connect-agent';
  return /\/settings\/?$/.test(path) ? 'settings' : 'inbox';
}


const FIRST_AGENT_SUPPRESSED_KEY = 'harklight.firstAgentPromptSuppressed';

const firstAgentKey = (account: string | null) => account ? `${FIRST_AGENT_SUPPRESSED_KEY}.${account}` : FIRST_AGENT_SUPPRESSED_KEY;

function firstAgentSuppressed(account: string | null): boolean {
  try {
    return sessionStorage.getItem(firstAgentKey(account)) === '1';
  } catch {
    return false;
  }
}

function suppressFirstAgent(account: string | null) {
  try {
    sessionStorage.setItem(firstAgentKey(account), '1');
  } catch {
    // Without storage the prompt stays away until this page is reloaded.
  }
}

/** What the person has typed and not sent, kept while the tab shows another account. */
export interface AppMemory {
  drafts: Map<string, ChatDraft>;
  questions: QuestionsMemory | null;
}
export const appMemory = (): AppMemory => ({ drafts: new Map(), questions: null });

/** Where the site holds several accounts: the list, and how to show another one. */
export interface AccountSwitch {
  accounts: Accounts;
  switchTo: (id: string) => void;
  addAccount: (path: string) => Promise<void>;
  clearDraft: (id: string) => Promise<void>;
}

/** The app for one account. Null: the site holds one, and nothing names it. */
export function App(props: AppProps) {
  return <AccountContext.Provider value={props.account ?? null}>
    <AccountApp {...props} />
    {props.accountSwitch && <NameAccountDialog accounts={props.accountSwitch.accounts} />}
  </AccountContext.Provider>;
}

interface AppProps {
  config: Config; store: Store; session: ClientSession;
  notificationIntent?: string | null;
  onNotificationSettled?: (needsSignIn: boolean) => void;
  account?: string | null;
  accountSwitch?: AccountSwitch;
  memory?: AppMemory;
}

function AccountApp(props: AppProps) {
  const { config, store, session } = props;
  const account = props.account ?? null;
  const [memory] = useState(() => props.memory ?? appMemory());
  /** The address of this page, without what a page before it added. */
  const here = () => withAccount(location.pathname, account);
  const s = useStore(store);
  const layout = useLayout();
  const [page, setPage] = useState<Page>(() => pageFromPath(location.pathname));
  const [notificationResult, setNotificationResult] = useState<NotificationOpenResult | null>(null);
  const [firstAgentEligible, setFirstAgentEligible] = useState(false);
  const [firstAgentCsrf, setFirstAgentCsrf] = useState<string | null>(null);
  const recordedFirstAgentActions = useRef(new Set<'opened' | 'dismissed'>());
  const integratedConnect = integratedAgentSetup(config);
  const accountConnect = accountAgentSetup(config);
  // Once the prompt is acted on it stays away for this browser session, even
  // across a reload, in case the account could not record the action.
  const [firstAgentDismissed, setFirstAgentDismissedState] = useState(() => firstAgentSuppressed(account));
  const setFirstAgentDismissed = useCallback((value: true) => {
    setFirstAgentDismissedState(value);
    suppressFirstAgent(account);
  }, []);
  const firstAgentSettings = config.accountUrl && config.componentsPath ? config.webSettingsPath : null;
  useEffect(() => {
    if (!firstAgentSettings) return;
    let live = true;
    void fetchWebSettings(firstAgentSettings).then((settings) => {
      if (!live) return;
      setFirstAgentEligible(settings?.first_agent_prompt === true);
      setFirstAgentCsrf(typeof settings?.first_agent_prompt_csrf_token === 'string'
        ? settings.first_agent_prompt_csrf_token : null);
    });
    return () => { live = false; };
  }, [firstAgentSettings]);
  const recordFirstAgentAction = useCallback((action: 'opened' | 'dismissed') => {
    setFirstAgentDismissed(true);
    if (!(integratedConnect || accountConnect) || !firstAgentCsrf || recordedFirstAgentActions.current.has(action)) return;
    recordedFirstAgentActions.current.add(action);
    void fetch(withAccount('/account/first-agent-prompt', account), {
      method: 'POST',
      credentials: 'same-origin',
      keepalive: true,
      headers: { 'Content-Type': 'application/json', 'X-CSRFToken': firstAgentCsrf },
      body: JSON.stringify({ action }),
    }).catch(() => undefined);
  }, [integratedConnect, accountConnect, firstAgentCsrf]);
  const recordAgentSetupOpened = useCallback(() => recordFirstAgentAction('opened'), [recordFirstAgentAction]);
  const [restoredFyi] = useState(() => {
    const state = history.state as HistoryPane | null;
    return !state?.search && (state?.fyi || state?.progress || state?.threadScope) && state.selected ? state : null;
  });
  const [threadSelection, setThreadSelection] = useState<string | null>((history.state as HistoryPane | null)?.threadSelection ?? restoredFyi?.selected ?? null);
  const [threadScope, setThreadScope] = useState<ThreadScope | undefined>(() => {
    const state = history.state as HistoryPane | null;
    return state?.search ? undefined : state?.threadScope;
  });
  const [tab, setTab] = useState<Tab>(restoredFyi?.tab ?? 'inbox');
  const [orders, setOrders] = useState<Record<Tab, ListOrder>>({ inbox: 'priority', replied: 'priority' });
  const [showFyi, setShowFyi] = useState(!!restoredFyi?.fyi);
  const [showProgress, setShowProgress] = useState(!!restoredFyi?.progress);
  const [showQuestions, setShowQuestions] = useState(() => !!config.flags.waitingQuestions && !!(history.state as HistoryPane | null)?.questions);
  const [showSearch, setShowSearch] = useState(false);
  const restoreSearchFocus = useRef(false);
  useLayoutEffect(() => {
    if (!showSearch && restoreSearchFocus.current) {
      restoreSearchFocus.current = false;
      document.getElementById('message-search-open')?.focus();
    }
  }, [showSearch]);
  const questionDrafts = useRef<QuestionsMemory | null>(null);
  if (config.flags.waitingQuestions && !questionDrafts.current) questionDrafts.current = memory.questions ??= questionsMemory();
  const questionsFocus = useRef(false);
  useLayoutEffect(() => {
    if (!showQuestions && questionsFocus.current) {
      questionsFocus.current = false;
      document.getElementById('waiting-questions-open')?.focus();
    }
  }, [showQuestions]);
  const restoreFyiFocus = useRef(false);
  const fyiMemory = useRef<FyiListMemory>({ order: 'priority', opener: null });
  const closingTab = useRef<Tab | null>(null);
  /** A message a step brought back before the messages had loaded. */
  const unchecked = useRef<string | null>(restoredFyi?.selected ?? null);
  // For the Back listener, which is added once and must see the current value.
  const fyiShown = useRef(showFyi);
  fyiShown.current = showFyi;
  const progressShown = useRef(showProgress);
  progressShown.current = showProgress;
  const current = useRef({ tab, selected: null as string | null, split: layout !== 'phone', groupFyi: false });
  const [selected, setSelected] = useState<string | null>(restoredFyi?.selected ?? null);
  const [shown, setShown] = useState(false);
  /** Whether the chat is open. Where there's room it shows as a side panel,
   * otherwise as a modal over the message; a resize switches between them and
   * keeps it open. */
  const [chatWanted, setChatWanted] = useState(!!restoredFyi?.chat);
  /** The person closed the side panel: it stays closed until they open chat. */
  const [panelClosed, setPanelClosed] = useState(false);
  const panel = layout === 'wide';
  /** Unsent chat text and files per message, kept while its chat is closed. */
  const drafts = useRef(memory.drafts);
  /** Close the chat. If opening it was a history step, step back, so the
   * browser's Back and the close control agree; otherwise just close it. */
  const closeChat = () => {
    if ((history.state as { chat?: boolean } | null)?.chat) history.back();
    else setChatWanted(false);
  };
  /** Opened from a chat reply row: the open is not reported, as on the phone. */
  const [viaReply, setViaReply] = useState(false);
  const [replyTarget, setReplyTarget] = useState<string>();
  /** How the person is getting to the message about to show. */
  const arriving = useRef<OpenContext | undefined>(undefined);
  /** The message last shown, and how each one was last reached. */
  // A reload that brings the last message back is not the person opening it.
  const lastOpened = useRef<string | null>(restoredFyi?.selected ?? null);
  const [reached, setReached] = useState(() => new Map<string, OpenContext>());
  /** Where focus belongs once a tapped control's answer has redrawn its line. */
  const refocus = useRef<{ from: 'list' | 'fyi' | 'view'; key: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const at = refocus.current;
    if (!at || store.state.markWrites.get(at.key) === 'sending') return;
    refocus.current = undefined;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !focused.matches('.quiet-control')) return;
    const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
    const row = at.from === 'list' ? all('.rows [data-row-key]').find((r) => r.dataset.rowKey === `m:${at.key}`)
      : at.from === 'fyi' ? all('button[data-fyi-key]').find((b) => b.dataset.fyiKey === at.key)?.closest<HTMLElement>('article')
      : document.querySelector<HTMLElement>('.detail');
    const target = row?.querySelector<HTMLElement>('.quiet-control')
      ?? row?.querySelector<HTMLElement>(at.from === 'view' ? '.msg-title' : '[data-testid="row"], button[data-fyi-key]');
    // The row may have moved: focus follows it, the list stays where the person was.
    target?.focus({ preventScroll: true });
  });
  const message = selected ? s.messages.get(selected) : undefined;
  // Detail changes parent at the phone boundary. Keep only its current choice
  // draft here; navigation or a new request revision starts a fresh one.
  const choiceDraft = useMemo<ChoiceDraftMemory>(() => ({}), [page, selected, message?.revision]);
  const oneWay = !!message && isProcessNotice(message);
  // Chat closes on the clock with no Server event: re-render when it does.
  const [closedTick, setClosedTick] = useState(0);
  const closesAt = message?.v2?.chatClosesAt;
  useEffect(() => {
    const wait = chatClosesIn(message);
    if (wait === null) return;
    // A timer waits at most 2^31-1 ms; the tick re-checks, so an early wake sets the next one.
    const t = setTimeout(() => setClosedTick((n) => n + 1), Math.min(wait, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [closesAt, message?.v2?.chatClosed, closedTick]);

  const threadNavigation = useRef<(() => void) | null>(null);
  useEffect(() => {
    const on = () => {
      const pending = threadNavigation.current;
      if (pending) { threadNavigation.current = null; pending(); return; }
      arriving.current = undefined;
      setPage(pageFromPath(location.pathname));
      const wasQuestions = !!questionDrafts.current && !!document.querySelector('.questions-page');
      if (wasQuestions) questionsFocus.current = true;
      setShowQuestions(!!config.flags.waitingQuestions && !!(history.state as HistoryPane | null)?.questions);
      let st = history.state as HistoryPane | null;
      if (document.querySelector('.search-head') && !st?.search) restoreSearchFocus.current = true;
      setShowSearch(!!st?.search);
      setThreadScope(st?.threadScope);
      if (st?.threadScope) {
        const leaving = current.current.selected && store.state.messages.get(current.current.selected);
        const sameThread = leaving && leaving.sender_id === st.threadScope.sender && leaving.v2?.thread === st.threadScope.name;
        const member = st.selected ?? (sameThread ? current.current.selected : st.threadSelection) ?? null;
        setThreadSelection(member);
        if (!st.selected) {
          st = { ...st, threadSelection: member };
          history.replaceState(st, '', location.href);
        }
      }
      const now = current.current;
      // Closing a list stays on its tab, whatever the step before it has become.
      const stay = closingTab.current;
      closingTab.current = null;
      if (stay && (st?.tab ?? stay) !== stay) {
        st = { selected: null, tab: stay };
        history.replaceState(st, '', location.href);
      }
      const to = st?.tab ?? now.tab;
      setTab(to);
      if ((fyiShown.current && !st?.fyi) || (progressShown.current && !st?.progress)) restoreFyiFocus.current = true;
      setShowFyi(!!st?.fyi);
      setShowProgress(!!st?.progress);
      // Beside the list, a step never brings back a message that has since left that tab.
      const sel = st?.selected ?? null;
      setShown(!!st?.shown);
      if (sel && !st?.shown) session.opened?.();
      if (sel && !store.state.loaded) unchecked.current = sel;
      if (sel && store.state.loaded && now.split && !st?.search && !st?.threadScope && sel !== now.selected && !progressDismissed(store.state.messages.get(sel)) && !onTab(store.state, sel, to, now.groupFyi)) {
        history.replaceState({ selected: null, chat: false, fyi: !!st?.fyi, progress: !!st?.progress, tab: to }, '', location.href);
        setSelected(null);
        setChatWanted(false);
        setViaReply(false);
        setReplyTarget(undefined);
        return;
      }
      setSelected(sel);
      setChatWanted(!!st?.chat);
      setViaReply(!!st?.viaReply);
      setReplyTarget(st?.replyTarget);
    };
    // A reload restores FYI detail, while an open list still starts fresh.
    if (((history.state as HistoryPane | null)?.fyi || (history.state as HistoryPane | null)?.progress) && !restoredFyi) {
      history.replaceState(null, '', location.href);
    }
    // The first entry records its tab, so Back to it restores that tab.
    const first = history.state as HistoryPane | null;
    if (first?.search) history.replaceState({ tab: first.tab ?? 'inbox' }, '', location.href);
    else if (!first?.tab) history.replaceState({ ...first, tab: restoredFyi?.tab ?? 'inbox' }, '', location.href);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);

  const base = useMemo(() => location.pathname.replace(/\/(inbox|settings|connect-agent)\/?$/, ''), []);
  const go = (p: Page, sel: string | null, chat: boolean, fromReply = false, fyi = false, replyTarget?: string, progress = false, shown = false, context?: OpenContext, openingThread?: ThreadScope) => {
    arriving.current = context;
    if (!shown) session.opened?.();
    setShown(shown);
    const previous = history.state as HistoryPane | null;
    const search = !!previous?.search && p === 'inbox' && !!sel && !shown;
    let scope = openingThread ?? (previous?.search && !search ? undefined : previous?.threadScope);
    const target = sel ? store.state.messages.get(sel) : undefined;
    if (scope && target && (target.sender_id !== scope.sender || target.v2?.thread !== scope.name)) scope = undefined;
    if (scope && previous?.chat && !chat && p === 'inbox' && layout !== 'phone' &&
        previous.threadScope?.sender === scope.sender && previous.threadScope.name === scope.name) {
      // Return to this thread's list, then push the new detail. The push drops
      // the discarded member's detail and Chat from the forward history.
      threadNavigation.current = () => go(p, sel, chat, fromReply, fyi, replyTarget, progress, shown, context, scope);
      history.go(-2);
      return;
    }
    setThreadScope(scope);
    const fyiBack = p === 'inbox' && fyi && sel
      ? chat ? previous?.fyiBack && previous.fyiBack + 1 : 1
      : undefined;
    const progressBack = p === 'inbox' && progress && sel
      ? chat ? previous?.progressBack && previous.progressBack + 1 : 1
      : undefined;
    if (scope && !previous?.selected && sel) history.replaceState({ ...previous, threadSelection: sel }, '', location.href);
    const writeHistory = (scope || search) && previous?.selected && !chat && !previous.chat && p === 'inbox' && layout !== 'phone'
      ? history.replaceState.bind(history) : history.pushState.bind(history);
    writeHistory({ search, threadScope: scope, threadSelection: sel ?? previous?.threadSelection, selected: sel, chat, viaReply: fromReply, fyi, tab, fyiBack, replyTarget, shown, ...(progress ? { progress, progressBack } : {}) }, '', withAccount(`${base}/${p}`, account));
    setPage(p);
    setShowSearch(search);
    setShowQuestions(false);
    setShowFyi(fyi);
    setShowProgress(progress);
    setSelected(sel);
    if (sel && scope) setThreadSelection(sel);
    setChatWanted(chat);
    setViaReply(fromReply);
    setReplyTarget(replyTarget);
  };

  const [blockedShowUrl, setBlockedShowUrl] = useState<string>();
  const showDestination = useEvent((destination: ShowDestination) => {
    if (destination.target === 'url') {
      const tab = window.open(destination.url, '_blank');
      if (tab) tab.opener = null;
      setBlockedShowUrl(tab ? undefined : destination.url);
      return;
    }
    const { key, target } = destination;
    if (target === 'chat' && page === 'inbox' && selected === key && chatVisible) return;
    const context: OpenContext = { via: destination.from ?? 'agent' };
    if (target === 'chat') {
      setPanelClosed(false);
      // Closing a cross-item Chat returns to its own detail, then to the prior screen.
      if (page !== 'inbox' || selected !== key) go('inbox', key, false, false, false, undefined, false, true, context);
      go('inbox', key, true, false, false, undefined, false, true, context);
      return;
    }
    const m = target === 'thread' ? store.state.messages.get(key) : undefined;
    const scope = m?.v2?.thread ? { sender: m.sender_id, name: m.v2.thread } : undefined;
    if (scope) {
      // The item's thread, positioned at the item: beside its detail where
      // there's room, otherwise the thread list itself.
      if (layout !== 'phone') {
        // The thread's own list step first, as opening a member does, so Back
        // to thread returns to it after a resize to the phone layout.
        history.pushState({ selected: null, tab, threadScope: scope, threadSelection: key, shown: true }, '', withAccount(`${base}/inbox`, account));
        go('inbox', key, false, false, false, undefined, false, true, context, scope);
        return;
      }
      go('inbox', null, false, false, false, undefined, false, true, context, scope);
      history.replaceState({ ...history.state, threadSelection: key }, '', location.href);
      setThreadSelection(key);
      return;
    }
    // A remote message Show (or a thread Show of an item without a thread)
    // lands on the message itself: an open Chat closes, the side panel
    // included. A browser notification open keeps the panel default.
    if (panel && destination.from !== 'notification') setPanelClosed(true);
    go('inbox', key, false, false, false, undefined, false, true, context);
  });
  useEffect(() => session.onShow?.(showDestination), [session, showDestination]);
  const showUrlNotice = blockedShowUrl && <div class="banner banner--show-url" role="status">
    Your browser blocked a link from opening.{' '}
    <a href={blockedShowUrl} target="_blank" rel="noopener" onClick={() => setBlockedShowUrl(undefined)}>Open link in a new tab</a>
  </div>;
  const openNotification = useEvent(async (intent: string, owns: () => boolean) => {
    const result = s.connection === 'ended' ? 'sign-in-required'
      : await session.openNotification?.(intent, owns) ?? 'unavailable';
    if (!owns()) return;
    props.onNotificationSettled?.(result === 'sign-in-required');
    setNotificationResult(result);
  });
  const notificationReady = s.loaded || s.connection === 'ended';
  useEffect(() => {
    if (!props.notificationIntent || !notificationReady || page !== 'inbox') return;
    let active = true;
    if (!notificationResult) void openNotification(props.notificationIntent, () => active);
    return () => { active = false; };
  }, [props.notificationIntent, notificationReady, page, notificationResult, openNotification]);

  // Where there's room the panel is open by default, unless the person
  // closed it. This also opens it when a resize makes room.
  useEffect(() => {
    if (panel && message && !oneWay && !panelClosed && !chatWanted) setChatWanted(true);
  }, [panel, message, oneWay, panelClosed, chatWanted]);

  // Narrowing below the room for the panel closes the chat; it opens over
  // the message only when the person asks for it there. A draft is kept.
  // Decided during render, so the modal never mounts for a frame; focus stays
  // on the message.
  const wasPanel = useRef(panel);
  const dropOnNarrow = wasPanel.current && !panel && chatWanted;
  useLayoutEffect(() => {
    if (dropOnNarrow) {
      setChatWanted(false);
      // The step that opened it no longer shows it, so stepping back to it must not either.
      const st = history.state as HistoryPane | null;
      if (st?.chat) {
        if (!st.threadScope) history.replaceState({ ...st, chat: false }, '', location.href);
        // Come back to the FYI detail so the next Back goes to the FYI list.
        if (st.fyi || st.threadScope) history.back();
      }
      if (document.activeElement === document.body || !document.activeElement) {
        document.querySelector<HTMLElement>('.detail .msg-title')?.focus();
      }
    }
    wasPanel.current = panel;
  }, [panel]);

  const groupFyi = !!config.flags.fyiInbox;
  const progressPage = !!config.flags.progressSeen;
  const selectBars = useMemo(() => createBarSelector(), []);
  const bars = useMemo(() => progressPage ? selectBars(s) : [], [s.messages, progressPage, selectBars]);
  current.current = { tab, selected, split: layout !== 'phone', groupFyi };
  const selectFyi = useMemo(() => createFyiSelector(), []);
  const repliedThreads = useMemo(() => tab === 'replied' ? doneThreads(s) : undefined, [tab, s.messages, s.answers, s.morePages]);
  const fyis = useMemo(() => {
    const items = groupFyi ? selectFyi(s, tab) : [];
    return repliedThreads?.size ? items.filter(item => !repliedThreads.has(item.key)) : items;
  }, [s.messages, s.answers, groupFyi, tab, selectFyi, repliedThreads]);
  const order = orders[tab];
  const listEntries = useMemo(() => entriesFor(s, tab, groupFyi, order, repliedThreads), [s.messages, s.answers, s.view, s.threads, tab, groupFyi, order, repliedThreads]);
  const rows = useMemo(() => messageRows(listEntries), [listEntries]);
  const readThreadHistory = tab === 'replied' && s.morePages && [...s.messages.values()].some(m => m.v2?.thread);
  useEffect(() => {
    if ((groupFyi || threadScope || readThreadHistory) && s.loaded && page === 'inbox') void session.loadAllPages();
  }, [groupFyi, threadScope, readThreadHistory, s.loaded, page, session]);
  useLayoutEffect(() => {
    if (!showFyi && restoreFyiFocus.current) {
      restoreFyiFocus.current = false;
      // The card goes when its list empties; the tab is then the nearest place.
      (document.querySelector<HTMLElement>('.fyi-summary') ?? document.querySelector<HTMLElement>('[role=tab][aria-selected=true]'))?.focus();
    }
  }, [showFyi]);
  // Checked before paint, so it never shows beside a list it has left.
  useLayoutEffect(() => {
    const sel = unchecked.current;
    if (!s.loaded || !sel) return;
    if (sel === selected && !showSearch && !threadScope && layout !== 'phone' && s.messages.has(sel) && !progressDismissed(s.messages.get(sel)) && !onTab(s, sel, tab, groupFyi, listEntries)) {
      history.replaceState({ selected: null, chat: false, fyi: showFyi, progress: showProgress, tab }, '', location.href);
      setSelected(null);
      setChatWanted(false);
      setViaReply(false);
    }
    if (s.messages.has(sel) || !s.morePages || sel !== selected) unchecked.current = null;
  });
  const openFyi = () => {
    session.opened?.();
    setShown(false);
    if (showFyi) return;
    fyiMemory.current = { order: 'priority', opener: null };
    history.pushState({ fyi: true, opened: true, tab }, '', here());
    setSelected(null);
    setShowProgress(false);
    setShowFyi(true);
  };
  // Opening Progress marks nothing seen: only its Mark all seen does.
  const openProgress = () => {
    session.opened?.();
    setShown(false);
    if (showProgress && !selected) return;
    history.pushState({ progress: true, opened: true, tab }, '', here());
    setSelected(null);
    setShowFyi(false);
    setShowProgress(true);
  };
  // Where the list and the detail show together, the detail follows the tab:
  // an open FYI list becomes the other tab's, and a message gives way to what
  // was last open there, if that is still on that tab.
  const panes = useRef<Partial<Record<Tab, { selected: string | null; fyi: boolean; viaReply: boolean }>>>({});
  const switchPane = (to: Tab) => {
    session.opened?.();
    setShown(false);
    panes.current[tab] = { selected, fyi: showFyi, viaReply };
    const last = panes.current[to];
    const showingFyiList = showFyi && !selected;
    const sel = !showingFyiList && last?.selected && onTab(s, last.selected, to, groupFyi) ? last.selected : null;
    const fyi = showingFyiList || !!last?.fyi;
    const reply = !!sel && !!last?.viaReply;
    // Switching tabs brings a message back; the person did not open it.
    lastOpened.current = sel;
    const state = { selected: sel, chat: false, viaReply: reply, ...(fyi ? { fyi: true } : {}), tab: to };
    history.replaceState(state, '', here());
    setShowFyi(fyi);
    setSelected(sel);
    setChatWanted(false);
    setViaReply(reply);
    setReplyTarget(undefined);
  };
  // Back to this tab's list: the step that opened it, if that was here.
  // Otherwise the tab was switched under it, and the step before may be
  // another tab's or another site's, so it just closes.
  const closeFyi = () => {
    if ((history.state as { opened?: boolean } | null)?.opened) {
      closingTab.current = tab;
      return history.back();
    }
    history.replaceState({ selected: null, tab }, '', here());
    restoreFyiFocus.current = true;
    setShowFyi(false);
    setShowProgress(false);
  };
  const backToProgress = () => {
    const steps = (history.state as HistoryPane | null)?.progressBack;
    if (steps) return history.go(-steps);
    history.replaceState({ progress: true, tab }, '', location.href);
    setSelected(null);
    setChatWanted(false);
    setViaReply(false);
  };
  const backToFyi = () => {
    const steps = (history.state as HistoryPane | null)?.fyiBack;
    if (steps) return history.go(-steps);
    // A detail restored by a tab switch can have a different tab behind it.
    history.replaceState({ fyi: true, tab }, '', location.href);
    setSelected(null);
    setChatWanted(false);
    setViaReply(false);
  };
  const chatVisible = !!message && !oneWay && chatWanted && !dropOnNarrow;
  useLayoutEffect(() => {
    if (message && page === 'inbox' && !chatVisible) document.querySelector<HTMLElement>('.detail .msg-title')?.focus({ preventScroll: true });
  }, [selected, !!message, page, chatVisible]);
  const focusItem = message?.v2?.item_id;
  useEffect(() => {
    if (!config.flags.webClient || !s.loaded || page === 'connect-agent') return;
    if (page === 'settings') session.reportFocus?.({ screen: 'settings' });
    else if (focusItem) session.reportFocus?.({ screen: chatVisible ? 'chat' : 'message', item_id: focusItem });
    else session.reportFocus?.({ screen: 'inbox' });
  }, [config.flags.webClient, s.loaded, page, focusItem, chatVisible, session]);

  // Opening detail reads the conversation. Seen requires an explicit action.
  useEffect(() => {
    if (!message || page !== 'inbox') return;
    if (viaReply) {
      if (chatVisible || oneWay) session.readConversation(message);
      return;
    }
    // Opening only loads history: Seen is written by an explicit action alone.
    session.readConversation(message);
  }, [message?.sender_id, message?.message_id, message?.revision, page, s.connection, viaReply, viaReply && chatVisible, oneWay]);

  // Every time the person opens a message's own view, Seen or not. Settings
  // over it, or its Chat, leaves it the same opening.
  useLayoutEffect(() => {
    if (page !== 'inbox') return;
    if (!selected) {
      lastOpened.current = null;
      return;
    }
    if (!message || lastOpened.current === selected) return;
    lastOpened.current = selected;
    const context = arriving.current ?? { via: 'other' };
    arriving.current = undefined;
    setReached((previous) => new Map(previous).set(selected, context));
    session.reportOpened?.(message, context);
  }, [page, selected, !!message]);

  // Opening a message is viewing it: it is marked Seen on every client of
  // this person. Agents are never told; Acknowledge stays an explicit action.
  // That includes a Progress bar's own page; opening the Progress page marks nothing.
  const viewed = !!message && personSeen(message);
  useEffect(() => {
    if (shown || !progressPage || !s.personSeen || !message || page !== 'inbox' || viewed) return;
    void session.markSeen?.([message]);
  }, [shown, progressPage, s.personSeen, message?.sender_id, message?.message_id, message?.revision, page, viewed]);

  const focusSearchDetail = showSearch && layout === 'phone';
  useLayoutEffect(() => {
    if (page === 'inbox' && (showFyi || showProgress || focusSearchDetail) && message) {
      document.querySelector<HTMLElement>('.detail .msg-title')?.focus();
    }
  }, [page, showFyi, showProgress, focusSearchDetail, message?.message_id]);

  const fromList = (key: string) => listContext(s, rows.map((r) => r.key), key, order);
  const open = useEvent((key: string) => {
    const m = s.messages.get(key);
    const scope = m?.v2?.thread ? { sender: m.sender_id, name: m.v2.thread } : undefined;
    const previous = history.state as HistoryPane | null;
    // A thread needs its own list step. Start it from the existing Search entry.
    const leaveDetail = showSearch && !!scope && !!previous?.selected;
    if (showSearch && (previous?.chat || leaveDetail)) {
      threadNavigation.current = () => open(key);
      history.go(previous?.chat && leaveDetail ? -2 : -1);
      return;
    }
    if (scope) {
      setThreadScope(scope);
      history.replaceState({ selected: null, tab, search: showSearch }, '', location.href);
      history.pushState({ selected: null, tab, search: showSearch, threadScope: scope, threadSelection: key }, '', location.href);
      if (!showSearch && phone && repliedThreads?.has(key)) {
        setThreadSelection(key);
        setSelected(null);
        return;
      }
    }
    go('inbox', key, false, false, false, undefined, false, false, showSearch ? { via: 'other' } : fromList(key), scope);
  });
  const backSteps = () => 1 + Number(!!selected) + Number((history.state as HistoryPane | null)?.chat === true);
  const backToInbox = () => {
    if (showSearch) { history.go(-backSteps()); return; }
    if (phone) { history.back(); return; }
    setThreadScope(undefined);
    history.replaceState({ ...history.state, threadScope: undefined }, '', location.href);
  };

  const openSearch = useEvent(() => {
    go('inbox', null, false);
    history.replaceState({ ...history.state, search: true }, '', location.href);
    setShowSearch(true);
  });
  const openQuestions = useEvent(() => {
    go('inbox', null, false);
    history.replaceState({ ...history.state, questions: true }, '', location.href);
    setShowQuestions(true);
  });
  const navigationRows = threadScope ? threadMembers(s.messages, threadScope).map(([key]) => ({ key })) : showSearch ? [] : rows;
  const openAdjacent = (key: string) => threadScope ? go('inbox', key, false) : open(key);
  const selectedRow = selected && (repliedThreads?.get(selected)?.newest ?? selected);
  const index = selected ? navigationRows.findIndex((r) => r.key === (threadScope ? selected : selectedRow)) : -1;
  const thread = selected ? s.threads.get(selected) : undefined;
  const unread = useCallback((k: string) => hasUnread(s, k), [s.messages, s.threads]);
  const seen = useCallback(
    (k: string) => {
      const m = s.messages.get(k);
      const a = s.answers.get(k);
      return m?.terminal?.outcome?.kind === 'seen' || (!!a?.seen && a.state === 'accepted') || (!!m && seenWithoutAnswer(m));
    },
    [s.messages, s.answers],
  );
  /** A row shows its message's submission while it is in flight or failed. */
  const submission = useCallback(
    (k: string): 'sending' | 'failed' | null => {
      const a = s.answers.get(k);
      const m = s.messages.get(k);
      if (!a || (m && m.terminal)) return null;
      return a.state === 'sending' ? 'sending' : a.state === 'failed' ? 'failed' : null;
    },
    [s.messages, s.answers],
  );
  const needsAnswer = useCallback(
    (k: string) => {
      const m = s.messages.get(k);
      return !!m && m.terminal === null && m.v2?.shared?.can_answer !== false && answerForm(m.payload).kind !== 'seen';
    },
    [s.messages],
  );

  const phone = layout === 'phone';
  const canWrite = session.canWrite(s);
  // Seen (eye) and Acknowledged (checkmark) as row actions, with the list's Mark all seen.
  const acknowledgeKey = useEvent((k: string) => {
    const m = s.messages.get(k);
    if (!m) return;
    if (seenKeepsOpen(m)) void session.markFyiSeen(m);
    else void session.answer(m, null, null, { seen: true, control: 'seen' });
  });
  const viewKey = useEvent((k: string) => {
    const m = s.messages.get(k);
    if (m) void session.markSeen?.([m]);
  });
  const unviewedRows = useMemo(() => progressPage && s.personSeen ? rows.filter((r) => !r.message.v2?.shared && !personSeen(r.message)) : [], [progressPage, s.personSeen, rows]);
  const markAllRowsSeen = useEvent(() => void session.markSeen?.(unviewedRows.map((r) => r.message)));
  const split = useMemo(() => progressPage ? {
    // Shared (group) items are outside Seen in this version: never shown unseen.
    viewed: (k: string) => { const m = s.messages.get(k); return !s.personSeen || !m || !!m.v2?.shared || personSeen(m); },
    canAcknowledge: (k: string) => {
      const m = s.messages.get(k);
      return !!m && m.terminal === null && answerForm(m.payload).kind === 'seen' && !seen(k) && s.answers.get(k)?.state !== 'sending';
    },
    onView: viewKey,
    onAcknowledge: acknowledgeKey,
    onMarkAllSeen: canWrite && unviewedRows.length && session.markSeen ? markAllRowsSeen : null,
    viewable: s.personSeen,
  } : undefined, [progressPage, s.personSeen, s.messages, s.answers, seen, canWrite, unviewedRows, session]);
  const replyText = useCallback((key: string, seq: number) => s.threads.get(key)?.turns.find(t => t.seq === seq)?.text ?? null, [s.threads]);
  const loadMore = useCallback(() => void session.loadMore(), [session]);
  const closeFyiList = useEvent(closeFyi);
  const openFyiMessage = useEvent((key: string, keys: string[], shownOrder: ListOrder) =>
    go('inbox', key, false, false, true, undefined, false, false, listContext(s, keys, key, shownOrder)));
  const mark = (from: 'list' | 'fyi' | 'view', key: string, value: MarkWrite, context: OpenContext) => {
    if (document.activeElement?.matches('.quiet-control')) refocus.current = { from, key };
    const m = s.messages.get(key);
    if (m) void session.setImportance?.(m, value, context);
  };
  const markRow = useEvent((key: string, value: MarkWrite) => mark('list', key, value, fromList(key)));
  const markFyi = useEvent((key: string, value: MarkWrite, keys: string[], shownOrder: ListOrder) =>
    mark('fyi', key, value, listContext(s, keys, key, shownOrder)));
  const importanceRows = s.importanceFeedback ? {
    line: (key: string, priority: Priority) => rowImportance(s, key, priority),
    onMark: markRow,
  } : undefined;
  const importanceFyi = s.importanceFeedback ? {
    line: (key: string, level: string | null) => rowImportance(s, key, level),
    onMark: markFyi,
  } : undefined;
  const viewPriority = message ? markOf(message.v2?.level ?? null, message.v2?.score ?? null) : null;
  const viewLine = message && viewImportance(s, selected!, viewPriority, reached.get(selected!));
  const openFyiList = useEvent(openFyi);
  const openProgressPage = useEvent(openProgress);
  const closeProgressPage = useEvent(closeFyi);
  const openBar = useEvent((key: string) => go('inbox', key, false, false, false, undefined, true));
  const fyiDigest = useMemo(() => groupFyi && (fyis.length > 0 || (tab === 'inbox' && s.morePages)) &&
    <FyiSummary tab={tab} items={fyis} incomplete={s.morePages} open={openFyiList} split={progressPage && (s.personSeen ? 'viewable' : true)} />,
    [groupFyi, fyis, tab, s.morePages, openFyiList, progressPage, s.personSeen]);
  // No bars is only known once every page has loaded: until then an older page may hold one.
  const progressKnown = progressPage && (bars.length > 0 || (s.loaded && !s.morePages));
  const progressSummary = useMemo(() => tab === 'inbox' && progressKnown &&
    <ProgressSummary viewable={s.personSeen} bars={bars} open={openProgressPage} />, [tab, progressKnown, bars, openProgressPage, s.personSeen]);
  const fyiSummary = progressSummary ? <>{progressSummary}{fyiDigest}</> : fyiDigest;
  const setListOrder = useEvent((next: ListOrder) => setOrders((previous) => ({ ...previous, [tab]: next })));
  const openListReply = useEvent((r: ReplyRow) => {
    const reply = r.message?.v2?.lastOriginReply ?? undefined;
    if (r.message && isProcessNotice(r.message)) {
      go('inbox', r.key, false, true, false, reply);
      return;
    }
    // The message first, then its chat over it, so closing the chat
    // returns to the message.
    setPanelClosed(false);
    go('inbox', r.key, false, true);
    go('inbox', r.key, true, true, false, reply);
  });
  const selectTab = useEvent((t: Tab) => {
    if (t === tab) {
      if (!phone && !showFyi && !showProgress) setSelected(null);
      return;
    }
    // Progress belongs to Inbox: switching tabs leaves it.
    if (showProgress) {
      history.replaceState({ selected: null, tab: t }, '', here());
      setShowProgress(false);
      setSelected(null);
      setChatWanted(false);
      setViaReply(false);
      setTab(t);
      return;
    }
    setTab(t);
    if (phone || !groupFyi) {
      history.replaceState({ ...(history.state as object | null), tab: t }, '', here());
      if (!phone) setSelected(null);
    } else switchPane(t);
  });
  const openSettings = useEvent(() => go('settings', selected, false, viaReply, showFyi, undefined, showProgress));

  const onAnswer = (a: AnswerChoice) => {
    if (!message) return;
    void answerMessage(session, message, a);
  };
  // The session sends the Seen action as a v2 choice.
  const onSeen = () => {
    if (!message) return;
    if (seenKeepsOpen(message)) void session.markFyiSeen(message);
    else void session.answer(message, null, null, { seen: true, control: 'seen' });
  };
  const onRetry = () => selected && session.retryAnswer(selected);
  const onEdit = () => selected && session.editFailedAnswer(selected);

  const imageUrl = useCallback((f: WireFile) => imageUrlFor(f, (id) => session.pictureBytes(id), s.pictureRetry), [session, s.pictureRetry]);
  const onReplyVisible = (seq: number) => {
    if (selected) session.markRead(selected, seq);
  };

  // Setup reached from the Inbox returns by stepping back, so browser Back
  // afterwards never reopens it; from anywhere else it is replaced by the Inbox.
  const setupFromInbox = useRef(false);
  const openAgentSetup = (event: MouseEvent) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (integratedConnect) {
      event.preventDefault();
      setupFromInbox.current = page === 'inbox';
      go('connect-agent', null, false);
    } else if (accountConnect) {
      recordFirstAgentAction('opened');
    } else {
      setFirstAgentDismissed(true);
    }
  };
  const backFromAgentSetup = (event: MouseEvent) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (setupFromInbox.current) {
      setupFromInbox.current = false;
      history.back();
      return;
    }
    history.replaceState({ selected: null, chat: false, tab: 'inbox' }, '', withAccount(`${base}/inbox`, account));
    setPage('inbox');
    setTab('inbox');
    setShowFyi(false);
    setSelected(null);
    setChatWanted(false);
    setViaReply(false);
    setReplyTarget(undefined);
  };

  // A screen arriving slides in a little, from the side that matches the way
  // the person is going: deeper (list, then a message) from the right, back
  // out to the left. Live updates keep the same screen, so they never move it.
  const screenId = `${page}|${showQuestions}|${showSearch}|${showFyi}|${showProgress}|${selected ?? ''}`;
  const screenDepth = page === 'settings' || page === 'connect-agent' || showQuestions ? 1 : selected ? 2 : showFyi || showProgress || showSearch ? 1 : 0;
  const lastScreen = useRef<{ id: string; depth: number } | null>(null);
  useLayoutEffect(() => {
    const was = lastScreen.current;
    lastScreen.current = { id: screenId, depth: screenDepth };
    if (!was || was.id === screenId) return;
    pushIn(document.querySelector<HTMLElement>('[data-screen]:not([hidden])'), screenDepth >= was.depth ? 1 : -1);
  }, [screenId, screenDepth]);

  // A paused account keeps whatever the tab already holds readable; only when
  // nothing was ever loaded is there nothing to show but the notice.
  const revisionFiles = useCallback((itemId: string, revision: number) =>
    session.revisionFiles?.(itemId, revision) ?? Promise.resolve([]), [session]);
  const inlineFiles = useMemo(() => config.flags.inlineFiles && s.messageFiles ? {
    picture: imageUrl,
    revision: revisionFiles,
  } : undefined, [config.flags.inlineFiles, s.messageFiles, imageUrl, revisionFiles]);

  if (s.connection === 'inactive' && !s.loaded) return <AccountNotice config={config} />;
  if (page === 'connect-agent' && integratedConnect) {
    return <>
      <ConnectAgentPage contentPath={config.connectAgentContentPath} sessionEndedPath={config.sessionEndedPath}
        onReady={recordAgentSetupOpened} onBack={backFromAgentSetup} />
      {showUrlNotice}
    </>;
  }
  if (page === 'settings') {
    return <>
      <Settings
        config={config}
        displayName={s.displayName}
        connection={s.connection}
        onBack={() => showFyi || showProgress ? history.back() : go('inbox', selected, false)}
        onSignOut={() => session.stop()}
        account={account}
        accountSwitch={props.accountSwitch}
        onConnectAgent={openAgentSetup}
      />
      {showUrlNotice}
    </>;
  }

  const notificationNotice = notificationResult && notificationResult !== 'opened' && (
    <div class="banner" role="status">
      {notificationResult === 'failed' ? 'Could not open the notification. Try opening it again.'
        : notificationResult === 'sign-in-required'
          ? <>Sign in to open this question. <a href={config.sessionEndedPath}>Sign in</a></>
          : <>This question is unavailable in this account. {config.accountUrl &&
            <a href={config.accountUrl}>Account</a>}</>}
    </div>
  );

  if (config.flags.waitingQuestions && showQuestions && questionDrafts.current) {
    return <InlineFiles.Provider value={inlineFiles}><DownloadBytes.Provider value={inlineFiles && ((id: string) => session.downloadBytes?.(id))}>
      <QuestionsPage state={s} store={store} session={session} memory={questionDrafts.current}
        notice={notificationNotice} close={() => history.back()} phone={phone} attachments={config.flags.attachments}
        answerForms={config.flags.answerForms} imageUrl={imageUrl} ui1Limits={s.fileLimits?.ui1} />
      {showUrlNotice}
    </DownloadBytes.Provider></InlineFiles.Provider>;
  }

  const sender = message ? senderLabel(message) : '';
  const fileHref = (id: string) => session.fileHref(id, !!message?.v2?.shared);

  const list = (
    <InboxList
      dismissals={s.dismissals} progressDismissal={s.progressDismissal} canWrite={canWrite}
      session={session}
      tab={tab}
      order={order}
      onOrder={setListOrder}
      fyiSummary={fyiSummary}
      summaryEmpty={!bars.length && !fyiDigest}
      entries={listEntries}
      selected={selectedRow}
      replyText={replyText}
      onOpenReply={openListReply}
      morePages={s.morePages}
      unread={unread}
      seen={seen}
      split={split}
      needsAnswer={needsAnswer}
      submission={submission}
      loaded={s.loaded}
      importance={importanceRows}
      onTab={selectTab}
      onOpen={open}
      onSettings={openSettings}
      onSearch={session.searchMessages && session.openSearchResult ? openSearch : undefined}
      onQuestions={config.flags.waitingQuestions ? openQuestions : undefined}
      onNearEnd={loadMore}
      phone={phone}
    />
  );

  const threadList = threadScope && <ThreadList scope={threadScope} active={!message || layout !== 'phone'} focusMember={!message} morePages={s.morePages} messages={s.messages} selected={selected ?? threadSelection}
    open={(key) => go('inbox', key, false)} back={backToInbox} backLabel={showSearch ? 'Search' : tab === 'replied' ? 'Replied' : 'Inbox'} />;
  const inboxPane = <>
    <div class="inbox-preserved" hidden={!!threadScope || showSearch}>{list}</div>
    {showSearch && <div class="inbox-preserved" hidden={!!threadScope}>
      <MessageSearch session={session} active={!threadScope && (!phone || !message)} phone={phone}
        selected={selected} onOpen={open} onBack={() => history.go(-backSteps())} />
    </div>}
    {threadList}
  </>;

  // Keyed by message and revision: a different message or a new revision
  // starts a fresh draft.
  const detail = message && (
    <Detail
      key={`${selected}\u0000${message.revision}`}
      message={message}
      choiceDraft={choiceDraft}
      position={index >= 0 ? { index: index + 1, total: navigationRows.length } : null}
      local={s.answers.get(selected!)}
      dismissControl={<DismissProgress clear={progressPage} message={message} enabled={s.progressDismissal} canWrite={canWrite} submission={s.dismissals.get(selected!)} session={session}
        onRemoved={() => document.querySelector<HTMLElement>('.detail .msg-title')?.focus()} />}
      unread={unread(selected!)}
      importance={viewLine ? { value: viewLine, priority: viewPriority, onMark: (value) => mark('view', selected!, value, reached.get(selected!) ?? { via: 'other' }) } : undefined}
      chatButton={!oneWay && (!panel || !chatVisible)}
      savedHistory={oneWay && <SavedConversation thread={thread} sender={sender} replyTarget={replyTarget}
        attachments={config.flags.attachments} fileHref={fileHref} onReplyVisible={onReplyVisible} />}
      phone={phone}
      attachments={config.flags.attachments}
      answerForms={config.flags.answerForms}
      choiceNotes={s.choiceNotes}
      ui1Notes={s.ui1Selections}
      ui1Limits={s.fileLimits?.ui1}
      imageUrl={imageUrl}
      canAct={canWrite}
      onPrev={index > 0 ? () => openAdjacent(navigationRows[index - 1].key) : null}
      onNext={index >= 0 && index < navigationRows.length - 1 ? () => openAdjacent(navigationRows[index + 1].key) : null}
      hideAdjacent={showSearch && !threadScope}
      backLabel={threadScope ? 'Back to thread' : showSearch ? 'Back to search' : showFyi ? 'Back to FYIs' : showProgress ? 'Back to Progress' : undefined}
      onBack={showFyi ? backToFyi : showProgress ? backToProgress : phone || (showSearch && !threadScope) ? () => history.back() : null}
      progressSeen={progressPage}
      onChat={() => {
        setPanelClosed(false);
        if ((showFyi || showProgress) && panel) setChatWanted(true);
        else go('inbox', selected, true, viaReply, showFyi, undefined, showProgress);
      }}
      onAnswer={onAnswer}
      onSeen={onSeen}
      onRetry={onRetry}
      onEdit={onEdit}
      fileHref={fileHref}
    />
  );

  const chat = message && (
    <Chat
      key={selected!}
      message={message}
      sender={sender}
      thread={thread}
      replyTarget={replyTarget}
      sends={s.chatSends}
      open={chatOpen(thread, message)}
      available={s.chatAvailable}
      attachments={config.flags.attachments}
      uploadCap={s.fileLimits?.cap ?? null}
      canSend={canWrite && canStartChatSend(message)}
      paused={s.connection === 'inactive'}
      column={panel}
      draft={drafts.current.get(selected!) ?? { text: '', files: [] }}
      onDraft={(d) => {
        if (d.text === '' && d.files.length === 0) drafts.current.delete(selected!);
        else drafts.current.set(selected!, d);
      }}
      onClose={() => {
        if (panel) setPanelClosed(true);
        closeChat();
      }}
      onSend={(text, files) => {
        void session.chat(message, text, files);
      }}
      onRetry={(op) => session.retryChat(op)}
      onDiscard={(op) => session.discardChat(op)}
      onRemovePendingFile={session.removeChatFile ? (op, file) => session.removeChatFile?.(op, file) : undefined}
      onReplyVisible={onReplyVisible}
      fileHref={fileHref}
    />
  );

  const banner = <ConnectionBanner state={s} config={config} onTryAgain={() => session.tryAgain()} />;

  const fyiList = groupFyi && showFyi && (
    <FyiList dismissals={s.dismissals} progressDismissal={s.progressDismissal} tab={tab} items={fyis} incomplete={s.morePages} session={session} canWrite={canWrite}
      memory={fyiMemory.current} active={!message} close={closeFyiList} openMessage={openFyiMessage} importance={importanceFyi} split={progressPage} viewable={s.personSeen} />
  );

  const progressList = progressPage && showProgress && (
    <ProgressPage viewable={s.personSeen} bars={bars} dismissals={s.dismissals} progressDismissal={s.progressDismissal} session={session} canWrite={canWrite}
      active={!message} phone={phone} close={closeProgressPage} openBar={openBar} />
  );

  const modal = chatVisible && !panel && (
    <ChatModal key="chat-modal" label={`Chat with ${sender}`} phone={phone} onClose={closeChat}>
      {showUrlNotice}
      {chat}
    </ChatModal>
  );

  const firstAgentPrompt = !props.notificationIntent && firstAgentEligible && !firstAgentDismissed && s.connection === 'connected' &&
    tab === 'inbox' && !message && !showSearch && !showFyi && !showProgress && <FirstAgentDialog href={config.componentsPath} onOpen={openAgentSetup}
      onDismiss={() => recordFirstAgentAction('dismissed')} />;

  const downloadBytes = (id: string) => session.downloadBytes?.(id);

  return (
    <InlineFiles.Provider value={inlineFiles}><DownloadBytes.Provider value={downloadBytes}>
      <div class={`app app--${layout}${chatVisible && panel ? ' app--chat' : ''}`}>
        <div class="phone-inbox-preserved" hidden={phone && (!!message || !!fyiList || !!progressList)}>{inboxPane}</div>
        <div class="main-col">
          {banner}
          {notificationNotice}
          {fyiList}
          {progressList}
          {detail || (!phone && !fyiList && !progressList && (
            <div class="nothing">
              <picture>
                <source media="(prefers-color-scheme: light)" srcSet={heronNavy} />
                <img src={heronMist} width="44" height="44" alt="" />
              </picture>
              <span>Select a message</span>
            </div>
          ))}
        </div>
        {chatVisible && panel && <div class="chat-col">{chat}</div>}
        {modal}
        {!modal && showUrlNotice}
        {firstAgentPrompt}
      </div>
    </DownloadBytes.Provider></InlineFiles.Provider>
  );
}

/**
 * Chat as a modal layer over its message, when there's no room for the side
 * panel: a native modal dialog, so the page under
 * it is inert, focus moves into it, Escape closes it, and screen readers
 * announce a dialog. Focus returns to whatever opened it when it closes.
 */
function ChatModal(p: { label: string; phone: boolean; onClose: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  // Close once through the app, however the close came: Escape (cancel), a
  // click outside, or the browser closing the dialog itself without a
  // cancelable cancel event.
  const closing = useRef(false);
  const requestClose = () => {
    if (closing.current) return;
    closing.current = true;
    p.onClose();
  };
  // A layout effect, so focus is back on the opener in the same step the
  // dialog closes, never left on the page body in between.
  useLayoutEffect(() => {
    const d = ref.current;
    const opener = document.activeElement as HTMLElement | null;
    if (d && !d.open) {
      if (typeof d.showModal === 'function') d.showModal();
      else d.setAttribute('open', '');
    }
    return () => {
      closing.current = true;
      popOut(d ?? null);
      if (d?.open) d.close();
      // Back to whatever opened it. Focus it now, so focus never rests on the
      // page body, then check once the update has finished: if the opener has
      // gone (a widening window turned the modal into the side panel and the
      // Chat button is no longer shown), move focus into the chat panel, or
      // else to the message.
      if (opener && opener.isConnected) opener.focus();
      queueMicrotask(() => {
        if (opener && opener.isConnected && opener.offsetParent !== null) {
          if (document.activeElement !== opener) opener.focus();
          return;
        }
        // The message now, then the chat panel once it has been drawn.
        document.querySelector<HTMLElement>('.detail .msg-title')?.focus();
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>('.chat-col .compose-field:not(:disabled), .chat-col .chat-head button')?.focus(),
        );
      });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      class={p.phone ? 'chat-modal chat-modal--phone' : 'chat-modal'}
      aria-label={p.label}
      onCancel={(e) => {
        // Escape: close through the app, so history and state follow.
        e.preventDefault();
        requestClose();
      }}
      onClose={requestClose}
      onClick={(e) => {
        // A click on the backdrop (outside the panel) closes it.
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      {p.children}
    </dialog>
  );
}

function ConnectionBanner({ state, config, onTryAgain }: { state: State; config: Config; onTryAgain: () => void }) {
  if (state.connection === 'inactive')
    return (
      <div class="banner banner--bad" role="status">
        Messages are paused for this account.{' '}
        {config.accountUrl ? (
          <a href={config.accountUrl}>Open your account</a>
        ) : (
          'Ask the person who runs this Harklight Server.'
        )}
      </div>
    );
  if (state.internalError) {
    const { op, status, token, requestId } = state.internalError;
    const details = [
      `Operation: ${op}`,
      `Error: ${token}`,
      ...(status === null ? [] : [`HTTP status: ${status}`]),
      `Request-Id: ${requestId ?? (op === 'feed' ? 'unavailable (SSE closing carries none)' : 'unavailable')}`,
    ].join('\n');
    const failed = state.connection === 'failed';
    const canRetry = failed || ['inbox', 'entries', 'read_position', 'file_preview'].includes(op);
    return (
      <div class="banner banner--bad" role="alert">
        {failed && state.loaded ? 'Live updates paused.' : 'Harklight Server could not finish the request.'}{' '}
        <button type="button" class="tool tool--inline" onClick={() => void navigator.clipboard.writeText(details).catch(() => undefined)}>
          Copy details
        </button>{' '}
        {canRetry && <button type="button" class="tool tool--inline" onClick={onTryAgain}>Try again</button>}
      </div>
    );
  }
  if (state.connection === 'reconnecting')
    return (
      <div class="banner" role="status">
        Reconnecting…
      </div>
    );
  if (state.connection === 'failed')
    return (
      <div class="banner banner--bad" role="alert">
        Harklight could not connect.{' '}
        <button type="button" class="tool tool--inline" onClick={onTryAgain}>
          Try again
        </button>
      </div>
    );
  return null;
}

/** The Server refused because the account cannot use messaging (B-5a). */
function AccountNotice({ config }: { config: Config }) {
  return (
    <div class="page">
      <main class="page-main notice-page">
        <h1 class="page-title">Messages are paused for this account</h1>
        {config.accountUrl ? (
          <>
            <p>Check your plan on your account page.</p>
            <a class="btn" href={config.accountUrl}>
              Open your account
            </a>
          </>
        ) : (
          <p>Ask the person who runs this Harklight Server.</p>
        )}
      </main>
    </div>
  );
}

/**
 * Shown while the web client is off for customers. Sign-in lands on /inbox,
 * so this leads on to the Devices page rather than ending there.
 */
export function NotYet({ config }: { config: Config }) {
  return (
    <div class="page">
      <main class="page-main notice-page">
        <h1 class="page-title">Web messaging is coming soon</h1>
        <p>For now, read and answer your messages in the Harklight iPhone app.</p>
        {config.devicesPath && (
          <a class="btn" href={config.devicesPath}>
            Go to your connections
          </a>
        )}
      </main>
    </div>
  );
}
