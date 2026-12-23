import type { CanvasPointerEvent } from "@widgetloom/protocol";
import { send } from "./vscode";

/**
 * Replays pointer input on the canvas overlay for the extension's end-to-end
 * tests: app coordinates go through the same zoom/scale mapping as a real
 * mouse. "down" hits whatever is under the point (a handle or the overlay);
 * "move"/"up" go to the overlay, as pointer capture would route them.
 */
export async function replayPointer(events: CanvasPointerEvent[]): Promise<void> {
  const targets: string[] = [];
  for (const e of events) {
    const overlay = document.querySelector<HTMLElement>("[data-testid=canvas-overlay]");
    if (!overlay) {
      targets.push("no overlay");
      break;
    }
    const scale = Number(overlay.dataset.scale);
    const r = overlay.getBoundingClientRect();
    const clientX = r.left + e.x * scale;
    const clientY = r.top + e.y * scale;
    const target = e.type === "down" ? (document.elementFromPoint(clientX, clientY) as HTMLElement | null) ?? overlay : overlay;
    if (e.type === "down") targets.push(target.dataset.handle ?? target.dataset.testid ?? target.tagName.toLowerCase());
    const type = { down: "pointerdown", move: "pointermove", up: "pointerup" }[e.type];
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
        button: 0,
        buttons: e.type === "up" ? 0 : 1,
        pointerId: 1,
        isPrimary: true,
        altKey: !!e.altKey,
        shiftKey: !!e.shiftKey,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  send({ kind: "testInputResult", targets });
}
