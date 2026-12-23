import { describe, expect, it } from "vitest";
import type { Rect } from "../geometry";
import { LABEL_HEIGHT, contentRects, labelWidth, paddingRoom, placeActions, placeLabel, tooSmall, type LabelFrame } from "./placement";

const frame = (more: Partial<LabelFrame> = {}): LabelFrame => ({ view: { scale: 0.5, tx: 200, ty: 100 }, viewport: { w: 800, h: 600 }, surface: { w: 800, h: 800 }, inset: 0, ...more });
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("the label of the selection hides nothing (UX-034)", () => {
  const text = "Text · 191 × 19";
  const box = { x: 36, y: 266, w: 191, h: 19 };
  const title = { x: 36, y: 234, w: 191, h: 26 };
  const at = (content: Rect[], f = frame(), b: Rect = box) => {
    const p = placeLabel(b, text, content, f);
    if (!p) return undefined;
    const s = f.view.scale;
    const label = { ...p, w: labelWidth(text), h: LABEL_HEIGHT };
    for (const c of [...content, b]) expect(hits(label, { x: c.x * s, y: c.y * s, w: c.w * s, h: c.h * s }), JSON.stringify([label, c])).toBe(false);
    return p;
  };

  it("is right above when that is blank, else right below", () => {
    expect(at([])).toEqual({ x: 18, y: 133 - LABEL_HEIGHT - 1 });
    expect(at([title])).toEqual({ x: 18, y: 142.5 + 1 });
  });

  it("goes beside the app when both are taken, away from the buttons there", () => {
    const below = { x: 0, y: 290, w: 800, h: 60 };
    expect(at([title, below])).toEqual({ x: 408, y: 133 });
    expect(at([title, below], frame({ taken: "right" }))).toEqual({ x: -labelWidth(text) - 8, y: 133 });
  });

  it("without room beside it goes over the app's name, then to a corner of the canvas, then away", () => {
    const below = { x: 0, y: 290, w: 800, h: 60 };
    expect(at([title, below], frame({ view: { scale: 0.5, tx: 60, ty: 100 }, viewport: { w: 520, h: 600 } }))).toEqual({ x: 18, y: -30 - LABEL_HEIGHT });
    expect(at([title, below], frame({ view: { scale: 0.5, tx: 60, ty: 20 }, viewport: { w: 520, h: 600 } }))).toEqual({ x: -52, y: -12 });
    expect(at([], frame({ view: { scale: 1, tx: 0, ty: 0 } }), { x: 0, y: 0, w: 800, h: 800 })).toBeUndefined();
  });

  it("is not cut off at the right edge, and stays above a strip", () => {
    const right = { x: 700, y: 300, w: 60, h: 40 };
    expect(at([], frame(), right)!.x + labelWidth(text)).toBeLessThanOrEqual(400);
    const below = at([{ x: 0, y: 200, w: 800, h: 65 }], frame({ inset: 360 }));
    expect(below!.y + LABEL_HEIGHT).toBeLessThanOrEqual(600 - 360 - 100);
  });

  it("content is every widget that shows something itself, not blank space or the selection", () => {
    const r = (widgetType: string, children: string[] = []) => ({ widgetType, children }) as never;
    const rect = (x: number) => ({ visible: [x, 0, 10, 10] as [number, number, number, number] });
    const records = { col: r("Column", ["a", "gap", "me"]), a: r("Text"), gap: r("SizedBox"), me: r("Text"), away: r("Text") };
    expect(contentRects(records, { col: rect(0), a: rect(1), gap: rect(2), me: rect(3), away: { visible: [0, 0, 0, 0] } }, "me")).toEqual([{ x: 1, y: 0, w: 10, h: 10 }]);
  });
});

describe("handles need room on screen (UX-034)", () => {
  it("the 32 px add button has none at 94%, and has them zoomed in", () => {
    const button = { x: 0, y: 0, w: 32, h: 32 };
    expect(tooSmall(button, 0.94)).toBe(true);
    expect(tooSmall(button, 4)).toBe(false);
  });

  it("a long thin widget keeps them, and so does one without an area", () => {
    expect(tooSmall({ x: 0, y: 0, w: 300, h: 8 }, 1)).toBe(false);
    expect(tooSmall({ x: 0, y: 0, w: 0, h: 8 }, 1)).toBe(false);
  });

  it("padding handles go away on the axis where they would lie on what is inside", () => {
    const edges = { left: 10, right: 10, top: 6, bottom: 6 };
    expect(paddingRoom({ x: 0, y: 0, w: 120, h: 24 }, edges, 1)).toEqual({ x: true, y: false });
    expect(paddingRoom({ x: 0, y: 0, w: 120, h: 60 }, edges, 1)).toEqual({ x: true, y: true });
  });
});

describe("the buttons of the selection never lie on it (UX-037)", () => {
  const size = { column: { w: 160, h: 32 }, row: { w: 160, h: 28 } };
  const place = (box: Rect, view: { scale: number; tx: number; ty: number }, viewport = { w: 800, h: 600 }, inset = 0) => placeActions(box, size, view, viewport, { w: 400, h: 500 }, inset);

  it("beside the app, level with the widget; at the right when only that has room", () => {
    const box = { x: 100, y: 200, w: 100, h: 50 };
    expect(place(box, { scale: 1, tx: 200, ty: 50 })).toEqual({ kind: "beside", side: "left", x: 172, y: 275, level: true });
    expect(place(box, { scale: 1, tx: 20, ty: 50 })).toMatchObject({ kind: "beside", side: "right", x: 448 });
  });

  it("above it, below it, or with the zoom controls when there is no room beside", () => {
    const narrow = { w: 420, h: 600 };
    const view = { scale: 1, tx: 10, ty: 10 };
    expect(place({ x: 100, y: 200, w: 200, h: 50 }, view, narrow)).toEqual({ kind: "above", x: 310, y: 174 });
    expect(place({ x: 100, y: 0, w: 200, h: 50 }, view, narrow)).toEqual({ kind: "below", x: 310, y: 68 });
    expect(place({ x: 0, y: 0, w: 400, h: 500 }, view, narrow)).toEqual({ kind: "controls" });
    expect(place({ x: 100, y: 0, w: 200, h: 50 }, view, narrow, 450)).toEqual({ kind: "controls" });
    expect(place({ x: 100, y: 900, w: 200, h: 50 }, view, narrow)).toEqual({ kind: "controls" });
  });
});
