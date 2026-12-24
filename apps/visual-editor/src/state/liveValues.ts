import { colorArguments, type ImplementedOperation, type LiveValue, type WidgetRecord } from "@widgetloom/protocol";
import { useDrafts, widgetOwner, type Owner } from "../inspector/drafts";
import { argbOf } from "../inspector/limits";
import { useEditor } from "../store";
import { send } from "../vscode";

/** Widgets whose own `color` is their background. For any other it colours text and icons. */
const filled = new Set(["Container", "Card"]);

/** What the app can show of [op] before it is written, or undefined. */
function liveValue(op: ImplementedOperation, record: WidgetRecord, tokens: readonly { name: string; value?: string }[]): Omit<LiveValue, "runtimeId"> | undefined {
  if (op.type === "setOpacity") return { kind: "opacity", value: op.value };
  if (op.type !== "setColor") return undefined;
  const type = record.widgetType.split("<")[0];
  const argument = colorArguments[type]?.[op.property];
  // Drawn as a border.
  if (!argument || type === "Divider") return undefined;
  const text = argbOf(("token" in op && op.token ? tokens.find((t) => t.name === op.token)?.value : "value" in op ? op.value : undefined) ?? "");
  if (!text) return undefined;
  return { kind: argument === "backgroundColor" || filled.has(type) ? "fill" : "ink", value: parseInt(text.slice(1), 16) };
}

/** The unapplied opacities and colours of what is on screen: each on every widget its code makes. */
export function liveValues(owners: Record<string, Owner>, records: Record<string, WidgetRecord>, tokens: readonly { name: string; value?: string }[]): LiveValue[] {
  const drafted = new Set(Object.values(owners).filter((o) => !o.lost && Object.values(o.items).some((i) => i.operation?.type === "setOpacity" || i.operation?.type === "setColor")).map((o) => o.key));
  if (drafted.size === 0) return [];
  return Object.values(records).flatMap((record) => {
    const { key } = widgetOwner(record);
    if (!drafted.has(key)) return [];
    return Object.values(owners[key].items).flatMap((i) => {
      const value = i.operation && liveValue(i.operation, record, tokens);
      return value ? [{ runtimeId: record.runtimeId, ...value }] : [];
    });
  });
}

/** Keeps the running app showing them: the whole list every time, so a dropped change goes back by itself. */
export function followLiveValues(): () => void {
  let sent = "[]";
  const update = () => {
    const { records, tokens, components } = useEditor.getState();
    const values = components.open ? [] : liveValues(useDrafts.getState().owners, records, tokens);
    const text = JSON.stringify(values);
    if (text === sent) return;
    sent = text;
    send({ kind: "liveValues", values });
  };
  const stops = [
    useDrafts.subscribe(update),
    useEditor.subscribe((s, old) => {
      if (s.records !== old.records || s.tokens !== old.tokens || s.components.open !== old.components.open) update();
    }),
  ];
  return () => stops.forEach((stop) => stop());
}
