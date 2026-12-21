import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { ClientSession } from '../client';
import { belongsToReplied, fyiSeen } from '../state/message';
import { keyOf, type HeldMessage } from '../state/types';
import { markOf, v2Unread } from '../v2/model';
import { Icon } from './Icon';
import { MessageRow } from './InboxList';
import { useDateKey } from './listHooks';

export function MessageSearch(p: {
  session: ClientSession;
  active: boolean;
  phone: boolean;
  selected: string | null;
  onOpen: (key: string) => void;
  onBack: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<HeldMessage[]>([]);
  const [nextPage, setNextPage] = useState<string>();
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [openFailed, setOpenFailed] = useState(false);
  const search = useRef<AbortController | null>(null);
  const opening = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const rows = useRef<HTMLDivElement>(null);
  const continuationButton = useRef<HTMLButtonElement>(null);
  const focusRow = useRef<number | undefined>(undefined);
  const lastHit = useRef<HTMLElement | null>(null);
  const dateKey = useDateKey();

  useLayoutEffect(() => () => {
    search.current?.abort();
    opening.current?.abort();
  }, [p.session]);
  useLayoutEffect(() => {
    if (!p.active || p.selected) return;
    if (lastHit.current?.isConnected) lastHit.current.focus({ preventScroll: true });
    else input.current?.focus();
  }, [p.active, p.selected]);
  useLayoutEffect(() => {
    const index = focusRow.current;
    focusRow.current = undefined;
    if (index === undefined) return;
    const target = rows.current?.querySelectorAll<HTMLButtonElement>('button.row')[index] ?? input.current;
    target?.focus();
  }, [results]);

  const load = (text: string, page?: string) => {
    search.current?.abort();
    const controller = new AbortController();
    search.current = controller;
    setStatus('loading');
    void p.session.searchMessages!(text, page, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (page !== undefined && document.activeElement === continuationButton.current) {
        if (result.messages.length) focusRow.current = results.length;
        else if (result.nextPage === undefined) focusRow.current = results.length - 1;
      }
      setResults(previous => page === undefined ? result.messages : [...previous, ...result.messages]);
      setNextPage(result.nextPage);
      setStatus('idle');
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('failed');
    });
  };
  const change = (text: string) => {
    if (text === query) return;
    opening.current?.abort();
    lastHit.current = null;
    setQuery(text);
    setResults([]);
    setNextPage(undefined);
    setOpenFailed(false);
    if (text) load(text);
    else {
      search.current?.abort();
      setStatus('idle');
    }
  };
  const open = (itemId: string) => {
    opening.current?.abort();
    const controller = new AbortController();
    opening.current = controller;
    setOpenFailed(false);
    if (document.activeElement instanceof HTMLElement) lastHit.current = document.activeElement;
    void p.session.openSearchResult!(itemId, controller.signal).then(key => {
      if (!controller.signal.aborted) p.onOpen(key);
    }).catch(() => {
      if (!controller.signal.aborted) setOpenFailed(true);
    });
  };

  return <aside class="side" aria-label="Message search" data-screen={p.phone && p.active ? true : undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      p.onBack();
    }}>
    <form role="search" class="side-head search-head" onSubmit={event => event.preventDefault()}>
      <button type="button" class="icon-btn" aria-label="Back from search" onClick={p.onBack}><Icon name="back" /></button>
      <input ref={input} type="search" aria-label="Search messages" placeholder="Search messages"
        value={query} onInput={event => change(event.currentTarget.value)} />
    </form>
    <div ref={rows} class="rows" aria-label="Search results" aria-busy={status === 'loading' || undefined}>
      {openFailed && <p class="rows-empty" role="status">Could not open this message.</p>}
      {results.map(message => {
        const key = keyOf(message);
        const replied = belongsToReplied(message, false);
        return <MessageRow key={key} messageKey={key} message={message} dateKey={dateKey}
          tab={replied ? 'replied' : 'inbox'} history={false} selected={key === p.selected}
          unread={v2Unread(message, undefined)} seen={fyiSeen(message)} needsAnswer={false}
          priority={markOf(message.v2?.level ?? null, message.v2?.score)} submission={null}
          onOpen={() => open(message.v2!.item_id)} />;
      })}
      {status === 'loading' && <p class="rows-empty" role="status">Searching…</p>}
      {status === 'idle' && !!query && !results.length && <p class="rows-empty" role="status">No matching messages.</p>}
      {(nextPage !== undefined || status === 'failed') && <div class="search-status">
        {status === 'failed' && <p role="status">{nextPage !== undefined ? 'Could not load more messages.' : 'Could not search messages.'}</p>}
        <button ref={continuationButton} type="button" class="btn btn--bordered"
          aria-disabled={status === 'loading' || undefined} onClick={() => {
            if (status !== 'loading') load(query, nextPage);
          }}>{status === 'failed' ? 'Try again' : 'Load more'}</button>
      </div>}
    </div>
  </aside>;
}
