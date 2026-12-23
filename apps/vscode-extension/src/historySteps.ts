/**
 * What the user asked the history for, as one place to go to.
 *
 * Undo and redo presses move a target back and forth, so quick or mixed
 * presses are never lost and never do more than they say: the controller
 * walks to the target one entry at a time and reloads the app once it is there.
 */

/** An edit under way. A press made meanwhile is about that edit. */
export interface PendingWrite {
  /** It is over, whatever came of it. */
  done: boolean;
  /** It became a history entry. */
  wrote: boolean;
}

/** Quick presses belong together: the reload waits this long after the last one that counted. */
export const PRESS_GAP_MS = 250;

type Ask =
  | { by: -1 | 1; at: number; during?: PendingWrite }
  | { entryId: number; side: "before" | "after"; at: number; during?: PendingWrite };

export const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** Collects presses and jumps until a run takes them. */
export class HistoryAsks {
  private asks: Ask[] = [];
  /** When the last press that moved the target was made. */
  private lastPress = 0;

  /** [during]: the edit that is still being written, if any. */
  press(by: -1 | 1, during?: PendingWrite): void {
    this.asks.push({ by, at: Date.now(), during });
  }

  jump(entryId: number, side: "before" | "after", during?: PendingWrite): void {
    this.asks.push({ entryId, side, at: Date.now(), during });
  }

  get waiting(): boolean {
    return this.asks.length > 0;
  }

  /** How long to wait for another press before reloading. */
  quietFor(): number {
    return Math.max(0, this.lastPress + PRESS_GAP_MS - Date.now());
  }

  /**
   * Moves [target] (a cursor in [entries]) by everything asked for so far, in
   * order. [notes]: what could not count, and why. An ask that waits for an
   * edit still under way stays for later.
   */
  take(target: number, entries: readonly { id: number }[]): { target: number; notes: string[] } {
    const now = this.asks.filter((a) => !a.during || a.during.done);
    this.asks = this.asks.filter((a) => a.during && !a.during.done);
    const notes: string[] = [];
    for (const ask of now) {
      if ("entryId" in ask) {
        const index = entries.findIndex((e) => e.id === ask.entryId);
        if (index < 0) notes.push("That history entry is no longer there.");
        else target = index + (ask.side === "after" ? 1 : 0);
        continue;
      }
      if (ask.during && !ask.during.wrote) {
        // It was meant for that edit: taking an older one back instead would be a surprise.
        notes.push(`${ask.by < 0 ? "Undo" : "Redo"} did nothing: the change it waited for was not written.`);
        continue;
      }
      const next = target + ask.by;
      if (next < 0) notes.push("Nothing to undo.");
      else if (next > entries.length) notes.push("Nothing to redo.");
      else {
        target = next;
        this.lastPress = Math.max(this.lastPress, ask.at);
      }
    }
    return { target, notes: [...new Set(notes)] };
  }
}
