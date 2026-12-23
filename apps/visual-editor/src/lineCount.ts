/** `+3 −1`: the lines the diff adds and removes. One edited line is `+1 −1`. */
export function lineCount(r: { changedLines: number; addedLines?: number; removedLines?: number }): string {
  if (r.addedLines === undefined || r.removedLines === undefined) return `${r.changedLines} line${r.changedLines === 1 ? "" : "s"}`;
  return [r.addedLines > 0 && `+${r.addedLines}`, r.removedLines > 0 && `−${r.removedLines}`].filter(Boolean).join(" ") || "0 lines";
}
