import * as path from "node:path";
import type { AppErrorInfo, AppErrorReport } from "@widgetloom/protocol";

/** Errors a reload can't cause: a tap handler, a picture that didn't download, a platform message. */
const unrelated = /^(gesture|gestures library|image resource service|services library|platform)$/i;

/** The same problem reports other numbers and object ids each time. */
const same = (summary: string) =>
  // One failed layout makes every widget around it say this too.
  summary.replace(/(was not laid out).*/, "$1").replace(/#[0-9a-f]{5}\b/gi, "#").replace(/-?\d+(\.\d+)?/g, "0");

/** Without the render object's id and state, which only mean something to Flutter. */
const plain = (summary: string) => summary.replace(/(was not laid out: \w+)#.*/, "$1");

const place = (e: AppErrorInfo) => (e.widget && e.file ? `${e.widget}@${path.basename(e.file)}` : undefined);

/** Two reports of one problem. Only told apart by place when both name one: Flutter shortens every report after the first. */
const matches = (a: AppErrorInfo, b: AppErrorInfo) =>
  same(a.summary) === same(b.summary) && (!place(a) || !place(b) || place(a) === place(b));

const whereOf = (e: AppErrorInfo) => (e.widget ? `${e.widget}${e.file ? `, ${path.basename(e.file)}${e.line ? `:${e.line}` : ""}` : ""}` : undefined);

/**
 * Tells the errors a change caused from the ones the app already had.
 *
 * Every reload rebuilds and lays out everything, so an error that is still
 * there is reported again. What was reported since the last reload is
 * therefore what the app had before the next change.
 */
export class AppErrorWatch {
  private seen: AppErrorInfo[] = [];
  private before: AppErrorInfo[] = [];
  private reloading = false;
  private late: { timer: NodeJS.Timeout; report: (r: AppErrorReport) => void } | undefined;

  add(e: AppErrorInfo): void {
    if (e.library && unrelated.test(e.library)) return;
    // A full report after others means somebody else reloaded the app in between.
    if (!this.reloading && !e.repeated && !this.late) this.seen = [];
    this.seen.push(e);
    if (this.late && !this.before.some((b) => matches(b, e))) {
      const { report } = this.late;
      this.stopLate();
      report(this.outcome()!);
    }
  }

  /** Before the write and reload of a change. */
  begin(): void {
    this.stopLate();
    this.before = this.seen;
    this.seen = [];
    this.reloading = true;
  }

  /** The change goes on and is reloaded once more: only what that reload reports counts, still against the app before the change. */
  again(): void {
    this.seen = [];
  }

  /** The app was reloaded. Ours or not: during a change both may happen (reload on save), and both are about it. */
  reloaded(): void {
    if (!this.reloading && !this.late) this.seen = [];
  }

  /** The reload failed, so the app still is what it was. */
  notReloaded(): void {
    this.seen = [...this.before, ...this.seen];
    this.reloading = false;
  }

  /** What the app reports now, new errors first. Undefined: nothing. */
  outcome(): AppErrorReport | undefined {
    this.reloading = false;
    const fresh = this.seen.filter((e) => !this.before.some((b) => matches(b, e)));
    const about = fresh.length > 0 ? fresh : this.seen;
    if (about.length === 0) return undefined;
    // The one with a place says the most; Flutter reports the cause first and what follows from it after.
    const first = about.find((e) => !e.repeated) ?? about[0];
    const more = new Set(about.map((e) => same(e.summary))).size - 1;
    const where = whereOf(first);
    return { fresh: fresh.length > 0, summary: plain(first.summary), ...(where ? { where } : {}), ...(more > 0 ? { more } : {}) };
  }

  /** Keeps looking for [ms] after a change was reported as fine. */
  watchLate(ms: number, report: (r: AppErrorReport) => void): void {
    this.stopLate();
    this.late = { report, timer: setTimeout(() => (this.late = undefined), ms) };
  }

  /** From here on an error may come from something else, such as a tap. */
  stopLate(): void {
    if (this.late) clearTimeout(this.late.timer);
    this.late = undefined;
  }

  /** Another app, or the same one started again. */
  reset(): void {
    this.stopLate();
    this.seen = [];
    this.before = [];
    this.reloading = false;
  }
}
