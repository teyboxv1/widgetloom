// @vitest-environment node
/** UX-009 and UX-032 through the extension host's real controller: undo, redo and jumps of any number of steps. */
import { parseWebviewToHost, type HostToWebview, type TransformRequest } from "@widgetloom/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAIN, rec, setArgument, sha, startHost } from "./hostHarness";
import * as stub from "./vscodeStub";

// Files the controller looks for on disk are the stand-in's documents.
vi.mock("node:fs", async (original) => {
  const real = await original<typeof import("node:fs")>();
  const { documents } = await import("./vscodeStub");
  return { ...real, existsSync: (p: string) => documents.has(p) || real.existsSync(p) };
});

const THEME = "C:/w/lib/theme.dart";
const MADE = "C:/w/lib/made.dart";
const theme = "const caramel = 1;\n";
const source = `Widget build() {
  return Row(
    children: [
      Container(width: 44),
      Text(size: 14),
    ],
  );
}
`;
const records = [
  rec({ runtimeId: "row", widgetType: "Row", children: ["box", "text"], source: { file: MAIN, line: 2, column: 10 } }),
  rec({ runtimeId: "box", widgetType: "Container", parentRuntimeId: "row", source: { file: MAIN, line: 4, column: 7 }, supportedOperations: ["setDimension"] }),
  rec({ runtimeId: "text", widgetType: "Text", parentRuntimeId: "row", source: { file: MAIN, line: 5, column: 7 }, supportedOperations: ["setTextStyle"] }),
];

let h: Awaited<ReturnType<typeof startHost>>;
let onReload: () => unknown;
/** Added to the engine's answer: the other files of the next edit. */
let others: object[] | undefined;
let computing: Promise<void> | undefined;

const compute = async (r: TransformRequest) => {
  await computing;
  const op = r.operation as { type: string; value?: number; fontSize?: number };
  if (op.value === 13) return { ok: false, file: MAIN, error: { code: "nonLiteralValue", message: "It is a variable." } };
  const extra = others ? { otherFiles: others } : {};
  others = undefined;
  return op.type === "setTextStyle" ? setArgument(r, "size", String(op.fontSize), extra) : setArgument(r, "width", String(op.value), extra);
};
const width = (value: number) => ({ kind: "applyOperation", operation: { type: "setDimension", widgetId: "box", dimension: "width", value } });
const undo = { kind: "command", command: "undo" };
const redo = { kind: "command", command: "redo" };

const text = () => h.document.getText();
const reloads = () => h.requests.filter((r) => r.method === "session.hotReload").length;
const kinds = (kind: HostToWebview["kind"]) => h.posted.filter((m) => m.kind === kind) as never as Record<string, never>[];
const inner = () => h.host as unknown as {
  history: { id: number }[]; historyState: { cursor: number; labels: string[] }; selectedKey?: { line: number };
  records: Map<string, object>; undo(): Promise<void>;
};
const cursor = () => inner().historyState.cursor;

/** Sends [messages], [gap] ms apart and without waiting for answers, then lets time pass until all are dealt with. */
async function burst(messages: unknown[], gap = 0): Promise<void> {
  const all: Promise<void>[] = [];
  for (const m of messages) {
    all.push(h.host.handleWebviewMessage(m));
    if (gap) await vi.advanceTimersByTimeAsync(gap);
  }
  let done = false;
  void Promise.all(all).then(() => (done = true));
  for (let i = 0; i < 6000 && !done; i++) await vi.advanceTimersByTimeAsync(20);
  expect(done).toBe(true);
}

/** Applies widths 50, 51…; returns the text after each, from the start. */
async function edits(n: number): Promise<string[]> {
  const states = [text()];
  for (let i = 0; i < n; i++) {
    await burst([width(50 + i)]);
    states.push(text());
  }
  forget();
  return states;
}
function forget() {
  h.posted.length = 0;
  h.requests.length = 0;
  stub.writes.length = 0;
  h.document.saves = 0;
}

beforeEach(async () => {
  vi.useFakeTimers();
  onReload = () => {};
  others = undefined;
  computing = undefined;
  h = await startHost(source, records, {
    "engine.compute": compute,
    "session.hotReload": async () => {
      await onReload();
      return { message: "Reloaded", ms: 5 };
    },
  });
  stub.openDocument(THEME, theme);
});
afterEach(() => {
  h.host.dispose();
  vi.useRealTimers();
});

describe("quick presses", () => {
  it.each([0, 30, 200])("three undos and three redos %i ms apart are three steps each, with one reload", async (gap) => {
    const states = await edits(3);
    await burst([undo, undo, undo], gap);
    expect(text()).toBe(source);
    expect([cursor(), reloads(), stub.writes.length, h.document.saves]).toEqual([0, 1, 3, 1]);
    expect(kinds("applied")).toHaveLength(1);
    expect(h.last("applied")).toMatchObject({ action: "undo", history: { steps: 3 }, reloadMs: 5 });
    forget();
    await burst([redo, redo, redo], gap);
    expect(text()).toBe(states[3]);
    expect([cursor(), reloads(), stub.writes.length, h.document.saves]).toEqual([3, 1, 3, 1]);
    expect(h.last("applied")).toMatchObject({ action: "redo", history: { steps: 3 } });
  });

  it("says which step it is on, and the list follows", async () => {
    await edits(3);
    await burst([undo, undo, undo]);
    const steps = kinds("transaction").flatMap((t) => (t.phase === "applying" ? [`${(t.history as { step: number }).step}/${(t.history as { of: number }).of}`] : []));
    expect([...new Set(steps)]).toEqual(["1/3", "2/3", "3/3"]);
    expect([...new Set(kinds("history").map((m) => m.cursor))]).toEqual([2, 1, 0]);
  });

  it("the methods a VS Code command would call count the same way", async () => {
    await edits(3);
    const all = Promise.all([inner().undo(), inner().undo()]);
    await burst([undo]);
    await all;
    expect(text()).toBe(source);
    expect(reloads()).toBe(1);
    const nothing = expect(inner().undo()).rejects.toThrow("Nothing to undo.");
    await vi.advanceTimersByTimeAsync(3000);
    await nothing;
  });

  it("undo and redo mixed end where the presses lead", async () => {
    const states = await edits(3);
    await burst([undo, undo, redo], 60);
    expect(text()).toBe(states[2]);
    expect(reloads()).toBe(1);
    expect(h.last("applied")).toMatchObject({ action: "undo", history: { steps: 1 } });
  });

  it("an undo taken back at once writes nothing and says so", async () => {
    const states = await edits(2);
    await burst([undo, redo]);
    expect(text()).toBe(states[2]);
    expect([reloads(), stub.writes.length, kinds("applied").length]).toEqual([0, 0, 0]);
    expect(h.last("historyNotice")!.message).toMatch(/^Nothing changed/);
  });

  it("presses past either end do what is there and say that was all", async () => {
    const states = await edits(2);
    await burst([undo, undo, undo, undo]);
    expect(text()).toBe(source);
    expect(h.last("applied")).toMatchObject({ history: { steps: 2, note: "There was nothing more to undo." } });
    forget();
    await burst([undo]);
    expect(h.last("historyNotice")!.message).toBe("Nothing to undo.");
    expect(reloads()).toBe(0);
    await burst([redo, redo, redo]);
    expect(text()).toBe(states[2]);
    expect(h.last("applied")).toMatchObject({ history: { steps: 2, note: "There was nothing more to redo." } });
  });

  it("a held key goes to the start, and does not put off the reload once it is there", async () => {
    await edits(6);
    let reloadedAt = 0;
    onReload = () => (reloadedAt ||= Date.now());
    const from = Date.now();
    await burst([undo], 500);
    await burst(Array.from({ length: 80 }, () => undo), 30);
    expect(text()).toBe(source);
    expect(cursor()).toBe(0);
    expect(reloadedAt).toBeGreaterThan(0);
    expect(reloads()).toBeLessThanOrEqual(2);
    // 80 presses take 2.4 s; the last reload did not wait for the key to be let go.
    expect(reloadedAt - from).toBeLessThan(2500);
  });

  it("presses during the reload are done too, and told as one", async () => {
    const states = await edits(4);
    let first = true;
    onReload = () => {
      if (!first) return;
      first = false;
      void h.host.handleWebviewMessage(undo);
      void h.host.handleWebviewMessage(undo);
    };
    await burst([undo]);
    expect(text()).toBe(states[1]);
    expect(reloads()).toBe(2);
    expect(kinds("applied")).toHaveLength(1);
    expect(h.last("applied")).toMatchObject({ history: { steps: 3 } });
  });
});

describe("when a step can't be done", () => {
  const token = async () => {
    others = [{ file: THEME, created: false, sourceSha256: sha(theme), newSha256: "", edits: [{ offset: 16, length: 1, replacement: "2" }] }];
    await burst([width(51)]);
  };
  const colours = () => stub.documents.get(stub.Uri.file(THEME).fsPath)!;

  it("several files go back together", async () => {
    await burst([width(50)]);
    await token();
    await burst([width(52)]);
    const after = [text(), colours().getText()];
    expect(after[1]).toBe("const caramel = 2;\n");
    forget();
    await burst([undo, undo, undo]);
    expect([text(), colours().getText()]).toEqual([source, theme]);
    expect(reloads()).toBe(1);
    await burst([redo, redo, redo]);
    expect([text(), colours().getText()]).toEqual(after);
  });

  it("stops at an entry whose file was changed by hand, keeps the steps before it, and reloads", async () => {
    await burst([width(50)]);
    const first = text();
    await token();
    const second = text();
    await burst([width(52)]);
    colours().edit([{ rangeOffset: 0, rangeLength: 0, text: "// mine\n" }]);
    forget();
    await burst([undo, undo, undo]);
    expect(text()).toBe(second);
    expect(first).not.toBe(second);
    expect(colours().getText()).toBe("// mine\nconst caramel = 2;\n");
    expect([cursor(), reloads(), h.document.saves]).toEqual([2, 1, 1]);
    expect(h.last("applied")).toMatchObject({
      action: "undo", reloadMs: 5,
      history: { steps: 1, stopped: { label: inner().historyState.labels[1], left: 2, message: expect.stringContaining("theme.dart changed after this edit") } },
    });
  });

  it("refused at the first step: nothing is written, nothing reloads, and it says none was done", async () => {
    await edits(3);
    h.document.edit([{ rangeOffset: 0, rangeLength: 0, text: "// mine\n" }]);
    const mine = text();
    forget();
    await burst([undo, undo]);
    expect(text()).toBe(mine);
    expect([cursor(), reloads(), h.document.saves]).toEqual([3, 0, 0]);
    expect(kinds("error")).toHaveLength(1);
    expect(h.last("error")).toMatchObject({ code: "staleSource", message: expect.stringMatching(/main\.dart changed after this edit.*None of the 2 steps was undone\.$/) });
  });

  it("typing between two steps is never overwritten", async () => {
    await edits(3);
    const write = stub.workspace.applyEdit;
    // The hand is quicker than the second step.
    stub.workspace.applyEdit = async (e) => {
      const ok = await write(e);
      stub.workspace.applyEdit = write;
      h.document.edit([{ rangeOffset: 0, rangeLength: 0, text: "// mine\n" }]);
      const moved = records.map((r) => ({ ...r, source: { ...r.source!, line: r.source!.line + 1 } }));
      h.replies["inspector.tree"] = () => ({ rootIds: ["row"], records: moved, elapsedMs: 1 });
      return ok;
    };
    await burst([undo, undo, undo]);
    expect(text()).toBe(`// mine\n${source.replace("44", "51")}`);
    expect(cursor()).toBe(2);
    expect(h.last("applied")).toMatchObject({ history: { steps: 1, stopped: { left: 2 } } });
    // The selection follows the typing instead of pointing at the old line.
    expect(inner().selectedKey).toMatchObject({ line: 5 });
  });

  it("a failed reload is told with the steps, and Retry reloads every file", async () => {
    await edits(3);
    onReload = () => {
      throw new Error("compile error");
    };
    await burst([undo, undo, undo]);
    expect(text()).toBe(source);
    expect(h.last("applied")).toMatchObject({ reloadError: "compile error", history: { steps: 3 } });
    onReload = () => {};
    await burst([{ kind: "command", command: "retryReload" }]);
    expect(h.last("reloaded")!.error).toBeUndefined();
  });

  it("a file that can't be saved is told; the steps stand and can be redone", async () => {
    const states = await edits(2);
    const { save } = h.document;
    h.document.save = async () => false;
    await burst([undo, undo]);
    expect(h.last("error")!.message).toMatch(/^Undid 2 steps in the editor, but main\.dart could not be saved/);
    expect([text(), cursor(), reloads()]).toEqual([source, 0, 0]);
    h.document.save = save;
    await burst([redo, redo]);
    expect(text()).toBe(states[2]);
  });

  it("without an app the files are saved and nothing claims a reload", async () => {
    await edits(3);
    Object.assign(h.host, { connection: { mode: "none" } });
    await burst([undo, undo, undo]);
    expect(text()).toBe(source);
    expect([reloads(), h.document.saves]).toEqual([0, 1]);
    expect(h.last("applied")).toMatchObject({ history: { steps: 3 } });
    expect(h.last("applied")!.reloadMs).toBeUndefined();
  });

  it("a created file is deleted after the text before it is on disk, and made again", async () => {
    others = [{ file: MADE, created: true, newSha256: "", edits: [{ offset: 0, length: 0, replacement: "class Made {}\n" }] }];
    await burst([width(50)]);
    await burst([width(51)]);
    const after = text();
    const made = stub.Uri.file(MADE).fsPath;
    expect(stub.documents.has(made)).toBe(true);
    forget();
    const saved: number[] = [];
    const write = stub.workspace.applyEdit;
    stub.workspace.applyEdit = async (e) => {
      if (e.deleted.length > 0) saved.push(h.document.saves);
      return write(e);
    };
    await burst([undo, undo]);
    stub.workspace.applyEdit = write;
    expect(saved).toEqual([1]);
    expect(text()).toBe(source);
    expect(stub.documents.has(made)).toBe(false);
    expect(reloads()).toBe(1);
    await burst([redo, redo]);
    expect(text()).toBe(after);
    expect(stub.documents.get(made)!.getText()).toBe("class Made {}\n");
  });
});

describe("while an edit is being written", () => {
  it("undo waits for the edit and then undoes that one", async () => {
    const states = await edits(1);
    let go = () => {};
    computing = new Promise((r) => (go = r));
    const all = burst([width(60), undo]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(text()).toBe(states[1]);
    go();
    await all;
    expect(text()).toBe(states[1]);
    expect(stub.writes).toHaveLength(2);
    expect(kinds("applied").map((m) => m.action)).toEqual(["apply", "undo"]);
    expect(cursor()).toBe(1);
  });

  it("an edit that is refused does not send the undo to an older one", async () => {
    const states = await edits(2);
    await burst([width(13), undo, undo]);
    expect(text()).toBe(states[2]);
    expect(cursor()).toBe(2);
    expect(kinds("applied")).toHaveLength(1);
    expect(h.last("historyNotice")!.message).toBe("Undo did nothing: the change it waited for was not written.");
  });

  it("nor does one that stops at a preview, which can still be applied", async () => {
    const states = await edits(1);
    inner().records.set("box", { ...inner().records.get("box")!, editKind: "repeated", repeatCount: 3 });
    await burst([width(60), undo]);
    expect(text()).toBe(states[1]);
    expect(h.last("historyNotice")).toBeDefined();
    await burst([{ kind: "applyPreview", previewId: h.last("preview")!.previewId }]);
    expect(text()).toContain("width: 60");
  });

  it("redo after a new edit has nothing to redo, and says so", async () => {
    await edits(2);
    await burst([undo]);
    forget();
    await burst([width(70), redo]);
    expect(text()).toContain("width: 70");
    expect(h.last("historyNotice")!.message).toBe("Nothing to redo.");
  });
});

it("only accepts a jump to an entry it could have sent", () => {
  expect(parseWebviewToHost({ kind: "historyJump", entryId: 3, side: "before" }).ok).toBe(true);
  for (const bad of [{ entryId: 0, side: "after" }, { entryId: 1.5, side: "after" }, { entryId: "1", side: "after" }, { entryId: 1, side: "at" }, { entryId: 1 }, { entryId: 1, side: "after", file: "x" }]) {
    expect(parseWebviewToHost({ kind: "historyJump", ...bad }).ok).toBe(false);
  }
});

describe("going to a state of the history", () => {
  const jump = (entryId: number, side = "after") => ({ kind: "historyJump", entryId, side });

  it("back, forward, and to before the first edit, each with one reload", async () => {
    const states = await edits(15);
    const ids = inner().history.map((e) => e.id);
    for (const [message, at, action, steps] of [
      [jump(ids[4]), 5, "undo", 10],
      [jump(ids[11]), 12, "redo", 7],
      [jump(ids[0], "before"), 0, "undo", 12],
      [jump(ids[14]), 15, "redo", 15],
    ] as const) {
      forget();
      await burst([message]);
      expect(text()).toBe(states[at]);
      expect([cursor(), reloads()]).toEqual([at, 1]);
      expect(h.last("applied")).toMatchObject({ action, history: { steps } });
      // Undone entries are still there.
      expect(inner().history).toHaveLength(15);
    }
  });

  it("a press during a jump goes on from where the jump leads", async () => {
    const states = await edits(6);
    await burst([jump(inner().history[3].id), undo]);
    expect(text()).toBe(states[3]);
    expect(reloads()).toBe(1);
  });

  it("an entry that is gone is told, not guessed", async () => {
    const states = await edits(2);
    await burst([jump(999)]);
    expect(text()).toBe(states[2]);
    expect(h.last("historyNotice")!.message).toBe("That history entry is no longer there.");
  });

  it("the list says when its oldest state is not the start", async () => {
    await edits(3);
    await burst([undo]);
    expect(h.last("history")!.trimmed).toBeUndefined();
    for (let i = 0; i < 50; i++) await burst([width(100 + i)]);
    expect(h.last("history")!.trimmed).toBe(true);
  });
});

describe("Flutter errors", () => {
  const FORCES = { summary: "BoxConstraints forces an infinite width.", library: "rendering library", widget: "Container", file: MAIN, line: 4, repeated: false };
  const OLD = { summary: "A RenderFlex overflowed by 14 pixels.", library: "rendering library", repeated: false };

  it("a new one is reported once for all steps; one from before is not blamed on them", async () => {
    onReload = () => h.notify("app.error", OLD);
    await edits(3);
    await burst([undo, undo]);
    expect(h.last("applied")).toMatchObject({ history: { steps: 2 }, appError: { fresh: false } });
    onReload = () => {
      h.notify("app.error", OLD);
      h.notify("app.error", { ...FORCES, repeated: true });
    };
    forget();
    await burst([redo, redo]);
    expect(kinds("applied")).toHaveLength(1);
    expect(h.last("applied")).toMatchObject({ history: { steps: 2 }, appError: { fresh: true, summary: FORCES.summary } });
  });

  it("one that only the state in between had is not reported", async () => {
    await edits(3);
    let n = 0;
    onReload = () => {
      if (n++ > 0) return;
      h.notify("app.error", FORCES);
      void h.host.handleWebviewMessage(undo);
    };
    await burst([undo]);
    expect(reloads()).toBe(2);
    expect(h.last("applied")).toMatchObject({ history: { steps: 2 } });
    expect(h.last("applied")!.appError).toBeUndefined();
  });

  it("a late one says how many steps it is about", async () => {
    await edits(2);
    await burst([undo, undo]);
    h.notify("app.error", FORCES);
    expect(h.last("appError")).toMatchObject({ action: "undo", steps: 2 });
  });
});

it("the component canvas takes the steps with one reload of its own", async () => {
  await edits(3);
  const host = h.host as unknown as { companion: unknown };
  Object.assign(h.host, { canvasMode: "components", componentState: { ...(h.host as never as { componentState: object }).componentState, status: "ready" }, previewCompanion: host.companion, connection: { mode: "none" } });
  await burst([undo, undo, undo]);
  expect(text()).toBe(source);
  expect(h.document.saves).toBe(1);
  expect(kinds("applied")).toHaveLength(1);
  expect(h.last("applied")).toMatchObject({ action: "undo", history: { steps: 3 } });
  expect(kinds("transaction").filter((t) => t.phase === "reloading")).toHaveLength(1);
});

describe("selecting", () => {
  it("an answer that a newer click overtook is not sent", async () => {
    const waiting: (() => void)[] = [];
    h.replies["inspector.layout"] = () => new Promise((r) => waiting.push(() => r({})));
    void h.host.handleWebviewMessage({ kind: "selectWidget", runtimeId: "box" });
    void h.host.handleWebviewMessage({ kind: "selectWidget", runtimeId: "text" });
    await vi.advanceTimersByTimeAsync(0);
    waiting[1]();
    await vi.advanceTimersByTimeAsync(0);
    waiting[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(kinds("selection").map((m) => m.runtimeId)).toEqual(["text"]);
    expect(h.host.selectedRuntimeId).toBe("text");
  });

  it("a widget that can't be selected is named", async () => {
    await burst([{ kind: "selectWidget", runtimeId: "gone" }]);
    expect(h.last("error")).toMatchObject({ notSelected: "gone" });
  });
});
