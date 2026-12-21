// Requests to client API v2. Each request stands alone: the sign-in cookie
// authorizes it, writes carry an Idempotency-Key, and every failure is turned
// into one shape (status, token, Request-Id) and recorded in the error log.

import { httpsUrl, sameOriginPath } from '../config';
import { parse, stringify } from '../state/json';
import type { ErrorDetails, ErrorLog } from './errorLog';
import { API_VERSION } from './version';
import { ERROR_TOKENS, type ErrorToken } from './wire';

export interface ApiDeps {
  /** Path of the API on this origin, for example `/v2`. */
  base: string;
  fetch: typeof fetch;
  log: ErrorLog;
  onInternalError?: (key: string, details: ErrorDetails) => void;
  onSuccess?: (key: string) => void;
  internalFaults?: Map<string, ApiError>;
}

/** A response arrived and it was not a success. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly token: ErrorToken | 'unknown',
    readonly requestId: string | null,
    readonly retryable: boolean,
    /** From Retry-After, on a 503. */
    readonly retryAfterMs: number | null,
    readonly field: string | null,
    readonly quota?: { message?: string; billingUrl?: string },
  ) {
    super(`${status} ${token}`);
  }
}

/** No response: a timeout, a dropped connection or a network error. The outcome is unknown. */
export class NetworkError extends Error {}

export interface Response2 {
  status: number;
  body: unknown;
  requestId: string | null;
  /** Idempotent-Replayed: true. The stored response of an earlier send with this key. */
  replayed: boolean;
}

export interface CallOptions {
  /** For the error log: what the request is for. */
  op: string;
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** A JSON body, or raw bytes for POST /v2/files. */
  json?: unknown;
  bytes?: Blob;
  idempotencyKey?: string;
  /** For POST /v2/files: the file's name, sent as Content-Disposition. */
  fileName?: string;
  responseBytes?: boolean;
  automatic?: boolean;
  continuation?: string;
  signal?: AbortSignal;
}

/** RFC 5987 ext-value: UTF-8, percent-encoded outside attr-char. */
export function contentDisposition(name: string): string {
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename*=UTF-8''${encoded}`;
}

function retryAfter(res: Response): number | null {
  const v = res.headers.get('retry-after');
  if (v === null || !/^[0-9]+$/.test(v.trim())) return null;
  return Number(v.trim()) * 1000;
}

export async function call(deps: ApiDeps, path: string, o: CallOptions): Promise<Response2> {
  const faultKey = `${o.op}:${o.method ?? 'GET'}:${path}`;
  const previous = o.automatic ? deps.internalFaults?.get(faultKey) : undefined;
  if (previous) throw previous;
  const headers: Record<string, string> = { accept: o.responseBytes ? 'application/octet-stream, application/json' : 'application/json' };
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    headers['content-type'] = 'application/json';
    body = stringify(o.json);
  } else if (o.bytes) {
    headers['content-type'] = o.bytes.type || 'application/octet-stream';
    if (o.fileName !== undefined) headers['content-disposition'] = contentDisposition(o.fileName);
    body = o.bytes;
  }
  headers['harklight-api-version'] = API_VERSION;
  if (o.continuation) headers['harklight-continuation'] = o.continuation;
  if (o.idempotencyKey) headers['idempotency-key'] = o.idempotencyKey;
  let res: Response;
  try {
    res = await deps.fetch(`${deps.base}${path}`, {
      method: o.method ?? 'GET',
      credentials: 'same-origin',
      // A signed-out browser gets 401 JSON, never a redirect; a redirect is
      // read as the sign-in having ended.
      redirect: 'manual',
      cache: 'no-store',
      headers,
      body,
      signal: o.signal,
    });
  } catch {
    if (o.signal?.aborted) throw o.signal.reason;
    deps.log.record({ op: o.op, status: null, token: 'network', requestId: null });
    throw new NetworkError(o.op);
  }
  const requestId = res.headers.get('request-id');
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    deps.log.record({ op: o.op, status: res.status || null, token: 'unauthorized', requestId });
    throw new ApiError(401, 'unauthorized', requestId, false, null, null);
  }
  let text: string;
  try {
    if (res.ok && o.responseBytes) {
      const body = await res.arrayBuffer();
      deps.onSuccess?.(faultKey);
      return { status: res.status, body, requestId, replayed: false };
    }
    text = await res.text();
  } catch {
    if (o.signal?.aborted) throw o.signal.reason;
    deps.log.record({ op: o.op, status: res.status, token: 'network', requestId });
    throw new NetworkError(o.op);
  }
  let parsed: unknown = null;
  if (text !== '') {
    try {
      parsed = parse(text);
    } catch {
      parsed = null;
    }
  }
  if (res.ok) {
    deps.onSuccess?.(faultKey);
    return { status: res.status, body: parsed, requestId, replayed: res.headers.get('idempotent-replayed') === 'true' };
  }
  const e = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  const token = ERROR_TOKENS.includes(e.error as ErrorToken) ? (e.error as ErrorToken) : 'unknown';
  if (o.method === 'DELETE' && res.status === 409 && token === 'already_closed') {
    return { status: res.status, body: parsed, requestId, replayed: false };
  }
  const id = requestId ?? (typeof e.request_id === 'string' ? e.request_id : null);
  const details = { op: o.op, status: res.status, token, requestId: id };
  deps.log.record(details);
  // A 5xx with no contract body comes from something in front of the Server
  // (a proxy while it restarts): treated like no response, retried.
  const retryable = token !== 'internal_error' && (typeof e.retryable === 'boolean' ? e.retryable : res.status >= 500);
  const quota = res.status === 409 && token === 'storage_quota_exceeded' ? {
    message: typeof e.message === 'string' ? e.message : undefined,
    billingUrl: sameOriginPath(e.billing_url) || httpsUrl(e.billing_url) ? e.billing_url : undefined,
  } : undefined;
  const error = new ApiError(res.status, token, id, retryable, token === 'internal_error' ? null : retryAfter(res), typeof e.field === 'string' ? e.field : null, quota);
  if (token === 'internal_error') {
    if (o.automatic) deps.internalFaults?.set(faultKey, error);
    deps.onInternalError?.(faultKey, details);
  }
  throw error;
}

/** A fresh UUIDv4 for an Idempotency-Key, minted once at the person's intent. */
export function newKey(): string {
  return crypto.randomUUID();
}

/** The path segment for an opaque id. */
export function seg(id: string): string {
  return encodeURIComponent(id);
}
