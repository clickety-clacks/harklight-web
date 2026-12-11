import { RawNumber } from '../state/json';

/** An ephemeral Show notification: it has no feed revision or replay cursor. */
export interface Show {
  show_id: string;
  device_id: string;
  item_id: string;
  target: 'message' | 'chat';
  /** Age since acceptance when the Server wrote this envelope, never an expiry. */
  held_ms: number;
}

export function readShow(value: unknown): Show | null {
  if (!value || typeof value !== 'object') return null;
  const s = value as Record<string, unknown>;
  const held = s.held_ms instanceof RawNumber ? Number(s.held_ms.text) : s.held_ms;
  if (typeof s.show_id !== 'string' || !s.show_id || typeof s.device_id !== 'string' || !s.device_id ||
      typeof s.item_id !== 'string' || !s.item_id || (s.target !== 'message' && s.target !== 'chat') ||
      typeof held !== 'number' || !Number.isFinite(held) || held < 0) return null;
  return { show_id: s.show_id, device_id: s.device_id, item_id: s.item_id, target: s.target, held_ms: held };
}
