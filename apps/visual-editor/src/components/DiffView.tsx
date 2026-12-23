import { cn } from "@/lib/utils";

interface Line {
  kind: "file" | "place" | "same" | "added" | "removed";
  text: string;
}

/**
 * The lines of a unified diff. The counts in `@@` say how many lines belong to
 * a hunk, so a removed `--x;` is not taken for the name of a file.
 */
export function diffLines(diff: string): Line[] {
  const out: Line[] = [];
  let [before, after] = [0, 0];
  for (const text of diff.split("\n")) {
    if (before > 0 || after > 0) {
      const kind = text[0] === "+" ? "added" : text[0] === "-" ? "removed" : "same";
      if (kind !== "added") before--;
      if (kind !== "removed") after--;
      out.push({ kind, text });
      continue;
    }
    const at = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(text);
    if (at) {
      [before, after] = [Number(at[2] ?? 1), Number(at[3] ?? 1)];
      out.push({ kind: "place", text: `Line ${Math.max(1, Number(at[1]))}` });
    } else if (text.startsWith("+++ ") && text !== "+++ /dev/null") {
      out.push({ kind: "file", text: text.slice(4).replace(/^b\//, "") });
    }
  }
  return out;
}

/** The changed lines, exactly as they will be written. */
export function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="m-0 w-max min-w-full font-mono text-[12px] leading-[1.45]">
      {diffLines(diff).map(({ kind, text }, i) => (
        <div
          key={i}
          className={cn(
            "px-2 whitespace-pre",
            kind === "added" && "bg-diff-added",
            kind === "removed" && "bg-diff-removed",
            kind === "place" && "text-muted-foreground",
            kind === "file" && "font-semibold",
          )}
        >
          {text || " "}
        </div>
      ))}
    </pre>
  );
}
