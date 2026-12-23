import { RawNumber } from '../state/json';

/** An ephemeral Show notification: it has no feed revision or replay cursor. */
interface ShowEnvelope {
  show_id: string;
  device_id: string;
  /** Age since acceptance when the Server wrote this envelope, never an expiry. */
  held_ms: number;
}

export type Show = ShowEnvelope & (
  | { target: 'message' | 'chat' | 'thread'; item_id: string }
  | { target: 'url'; url: string }
);

export function readShow(value: unknown): Show | null {
  if (!value || typeof value !== 'object') return null;
  const s = value as Record<string, unknown>;
  const held = s.held_ms instanceof RawNumber ? Number(s.held_ms.text) : s.held_ms;
  if (typeof s.show_id !== 'string' || !s.show_id || typeof s.device_id !== 'string' || !s.device_id ||
      typeof held !== 'number' || !Number.isFinite(held) || held < 0) return null;
  const envelope = { show_id: s.show_id, device_id: s.device_id, held_ms: held };
  if (s.target === 'url' && typeof s.url === 'string' && s.url) {
    return { ...envelope, target: 'url', url: s.url };
  }
  if ((s.target === 'message' || s.target === 'chat' || s.target === 'thread') && typeof s.item_id === 'string' && s.item_id) {
    return { ...envelope, target: s.target, item_id: s.item_id };
  }
  return null;
}
