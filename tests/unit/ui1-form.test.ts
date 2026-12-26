// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from '../../src/state/json';
import { compose, emptyDraft, toPoint, actionTextKey } from '../../src/ui1/form';
import { answerForm } from '../../src/state/message';

const corpus = parse(readFileSync(new URL('../fixtures/attention-client-ui1-conformance-v3.json', import.meta.url), 'utf8')) as {
  cases: { id: string; document: Record<string, unknown> }[];
};
const all = corpus.cases.find((c) => c.id === 'accept-all-primitives-inputs-scenes-constructors-and-optionals')!.document;

describe('exact JSON', () => {
  it('keeps numbers a JavaScript number cannot hold, and writes them back unchanged', () => {
    const v = parse('{"a":18446744073709551617,"b":9007199254740993,"c":1e1000,"d":1.5,"e":-0}') as Record<string, unknown>;
    expect(stringify(v)).toBe('{"a":18446744073709551617,"b":9007199254740993,"c":1e1000,"d":1.5,"e":-0}');
  });
});

describe('composing a custom form answer', () => {
  it('builds the answer the iPhone app builds', () => {
    const d = emptyDraft();
    d.selected.cover = 'cover-b';
    d.text.note = '  Exact note\n🗺  ';
    d.points.location = { x: 500, y: 500 };
    const c = compose(all, d);
    expect(c.ok).toBe(true);
    if (!c.ok) return;
    expect(stringify(c.answer)).toBe(
      '{"cover":{"cover":"B","issue":18446744073709551617},"note":"  Exact note\\n🗺  ","location":{"x":500,"y":500},"details":[true,{"x":500,"y":500}]}',
    );
  });
  it('sends a choice whose value is JSON null, or any other JSON, back exactly', () => {
    for (const [value, expected] of [
      [null, 'null'],
      [{ nested: [1, null, 'x'], ok: false }, '{"nested":[1,null,"x"],"ok":false}'],
      ['', '""'],
      [0, '0'],
    ] as const) {
      const doc = parse(stringify(all)) as typeof all;
      const cover = (doc.inputs as { id: string; actions: { id: string; value?: unknown }[] }[])
        .find((input) => input.id === 'cover')!;
      cover.actions.find((a) => a.id === 'cover-b')!.value = value;
      const d = emptyDraft();
      d.selected.cover = 'cover-b';
      d.text.note = 'note';
      d.points.location = { x: 1, y: 2 };
      const c = compose(doc, d);
      expect(c.ok).toBe(true);
      if (!c.ok) return;
      expect(stringify((c.answer as Record<string, unknown>).cover)).toBe(expected);
    }
  });

  it('sends a text action’s words as the input’s value', () => {
    const d = emptyDraft();
    d.selected.cover = 'note-action';
    d.actionText[actionTextKey('cover', 'note-action')] = 'Neither';
    d.points.location = { x: 1, y: 2 };
    const c = compose(all, d);
    expect(c.ok && (c.answer as Record<string, unknown>).cover).toBe('Neither');
  });
  it('is incomplete until every choice and point is set, and something has content', () => {
    const d = emptyDraft();
    expect(compose(all, d)).toEqual({ ok: false, reason: 'incomplete' });
    d.selected.cover = 'cover-a';
    expect(compose(all, d)).toEqual({ ok: false, reason: 'incomplete' });
    d.points.location = { x: 0, y: 1000 };
    expect(compose(all, d).ok).toBe(true);
  });
  it('maps the pointer to the app’s 0..1000 grid', () => {
    const r = { left: 20, top: 40, width: 200, height: 100 };
    expect(toPoint(68, 101, r)).toEqual({ x: 240, y: 610 });
    expect(toPoint(-50, 500, r)).toEqual({ x: 0, y: 1000 });
  });
  it('requires enabled forms and all referenced files before accepting a custom screen', () => {
    const files = ['cover-a.jpg', 'cover-b.jpg', 'floor plan.png'];
    expect(answerForm({ answer_ui: all } as never, { enabled: false, fileNames: files })).toMatchObject({ kind: 'choices', notShown: true, choices: [{ id: 'reply', kind: 'text' }] });
    expect(answerForm({ answer_ui: all } as never, { enabled: true, fileNames: files }).kind).toBe('ui1');
    expect(answerForm({ answer_ui: all } as never, { enabled: true, fileNames: [] })).toEqual({ kind: 'unknown' });
  });
});
