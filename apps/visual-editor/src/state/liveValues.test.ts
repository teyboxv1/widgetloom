import type { ImplementedOperation, WidgetRecord } from "@widgetloom/protocol";
import { beforeEach, expect, it, vi } from "vitest";
import { discard, dropChange, setItem, useDrafts, widgetOwner } from "../inspector/drafts";
import { useEditor } from "../store";
import { followLiveValues, liveValues } from "./liveValues";

const sent = vi.hoisted(() => [] as unknown[]);
vi.mock("../vscode", async (original) => ({ ...(await original<object>()), send: (m: unknown) => sent.push(m) }));

const rec = (runtimeId: string, widgetType: string, line: number): WidgetRecord => ({
  runtimeId, widgetType, children: [], createdByLocalProject: true, editable: true, editKind: "editable", supportedOperations: [],
  source: { file: "C:/w/lib/main.dart", line, column: 3 },
});
const [a, b, text, divider] = [rec("a", "FilledButton", 5), rec("b", "FilledButton", 5), rec("t", "Text", 9), rec("d", "Divider", 12)];
const records = { a, b, t: text, d: divider };

function draft(r: WidgetRecord, id: string, operation: ImplementedOperation) {
  const info = widgetOwner(r);
  useDrafts.setState((s) => (s.owners[info.key] ? s : { owners: { ...s.owners, [info.key]: { ...info, fields: {}, items: {} } } }));
  setItem(info.key, { id, label: id, operation });
}
const now = () => liveValues(useDrafts.getState().owners, records, [{ name: "Brand.main", value: "#FF3E2723" }]);

beforeEach(() => {
  sent.length = 0;
  useDrafts.setState({ owners: {} });
  useEditor.setState({ records: {}, tokens: [] });
});

it("shows a change on every widget its code makes, and knows backgrounds from text", () => {
  draft(a, "opacity", { type: "setOpacity", widgetId: "a", value: 0.4 });
  draft(a, "color-backgroundColor", { type: "setColor", widgetId: "a", property: "backgroundColor", value: "#C67C4E" });
  draft(text, "color-color", { type: "setColor", widgetId: "t", property: "color", token: "Brand.main" });
  const button = [{ kind: "opacity", value: 0.4 }, { kind: "fill", value: 0xffc67c4e }];
  expect(now()).toEqual([
    ...button.map((v) => ({ runtimeId: "a", ...v })),
    ...button.map((v) => ({ runtimeId: "b", ...v })),
    { runtimeId: "t", kind: "ink", value: 0xff3e2723 },
  ]);
});

it("leaves out what the app can't show before it is written", () => {
  draft(divider, "color-color", { type: "setColor", widgetId: "d", property: "color", value: "#FF0000" });
  draft(text, "color-color", { type: "setColor", widgetId: "t", property: "color", token: "Unknown.name" });
  draft(a, "padding", { type: "setMargin", widgetId: "a" } as never);
  expect(now()).toEqual([]);
});

it("sends the whole list on every change, follows new ids, and an empty one when all is dropped", () => {
  const stop = followLiveValues();
  useEditor.setState({ records });
  expect(sent).toEqual([]);
  draft(text, "opacity", { type: "setOpacity", widgetId: "t", value: 0.5 });
  expect(sent.at(-1)).toEqual({ kind: "liveValues", values: [{ runtimeId: "t", kind: "opacity", value: 0.5 }] });
  useEditor.setState({ records: { t2: { ...text, runtimeId: "t2" } } });
  expect(sent.at(-1)).toMatchObject({ values: [{ runtimeId: "t2" }] });
  draft(text, "color-color", { type: "setColor", widgetId: "t2", property: "color", value: "#80FF0000" });
  dropChange(widgetOwner(text).key, "opacity");
  expect(sent.at(-1)).toMatchObject({ values: [{ kind: "ink", value: 0x80ff0000 }] });
  discard(widgetOwner(text).key);
  expect(sent.at(-1)).toEqual({ kind: "liveValues", values: [] });
  const n = sent.length;
  stop();
  draft(text, "opacity", { type: "setOpacity", widgetId: "t", value: 0.5 });
  expect(sent).toHaveLength(n);
});
