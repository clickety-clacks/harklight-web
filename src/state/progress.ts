import { RawNumber } from './json';
import { isProgress } from './message';
import type { Json, JsonObject } from './types';

export interface ProgressSnapshot {
  percent: number;
  stage: string;
  updatedAt: number;
  segments: { width: number; stage: string }[];
}
const number = (value: Json | undefined) => value instanceof RawNumber ? Number(value.text) : typeof value === 'number' ? value : NaN;
const object = (value: Json | undefined): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof RawNumber);
const note = (value: Json | undefined) => value == null || typeof value === 'string';

/** Native ProgressSnapshot rules; malformed marked items still route as Progress. */
export function progressSnapshot(payload: JsonObject): ProgressSnapshot | null {
  const p = payload.progress;
  if (!isProgress(payload) || !object(p) || !note(p.note) || typeof p.stage !== 'string' || typeof p.updated_at !== 'string' || !Array.isArray(p.segments)) return null;
  const percent = number(p.percent);
  const updatedAt = Date.parse(p.updated_at);
  if (!(percent >= 0 && percent <= 100) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/.test(p.updated_at) || !Number.isFinite(updatedAt)) return null;
  const segments = [];
  for (const segment of p.segments) {
    if (!object(segment) || typeof segment.stage !== 'string' || !note(segment.note)) return null;
    const width = number(segment.width);
    if (!(width >= 0 && width <= 100)) return null;
    segments.push({ width, stage: segment.stage });
  }
  if (Math.abs(segments.reduce((sum, segment) => sum + segment.width, 0) - percent) >= 0.000001) return null;
  return { percent, stage: p.stage, updatedAt, segments };
}
