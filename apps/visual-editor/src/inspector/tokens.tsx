import { useState, type ReactNode } from "react";
import type { ColorTokenInfo, ImplementedOperation } from "@widgetloom/protocol";
import { cn } from "@/lib/utils";
import { useEditor } from "../store";
import { inherited } from "./values";
import { useColorUses } from "../state/uses";
import { argbOf, colorProblem, isHex, shortColor } from "./limits";
import { FieldNote, problemProps, useValueField } from "./valueField";

/** Phase 7 S3: colours by name. A colour draft is either a hex literal or a package token. */
export type ColorDraft = { hex: string; token?: undefined } | { token: string; hex?: undefined };

const swatchOf = (hex: string | undefined) => (hex && isHex(hex) ? `#${hex.slice(-6)}` : "#808080");
/** [picked] from a colour picker, as solid as [before]. */
const repainted = (before: string, picked: string) => shortColor(`${(argbOf(before) ?? "#FF").slice(0, 3)}${picked.slice(1)}`);
const tokenShort = (name: string) => name.split(".").pop() ?? name;

/** A small swatch with a token's name; the tooltip says where it is defined. */
export function TokenChip({ token, onClick, selected }: { token: ColorTokenInfo; onClick?: () => void; selected?: boolean }) {
  const title = useTokenTitle(token);
  const Tag = onClick ? "button" : "span";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      title={title}
      aria-label={onClick ? `Use ${token.name}` : undefined}
      aria-pressed={onClick ? !!selected : undefined}
      onClick={onClick}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 rounded-md border px-1.5 font-mono text-[11px] leading-5",
        selected ? "border-ring bg-accent" : "border-input-border bg-input",
        onClick && "hover:bg-accent",
      )}
    >
      <span className="size-2.5 shrink-0 rounded-full border border-black/20" style={{ background: token.theme ? "conic-gradient(#888,#ccc,#888)" : swatchOf(token.value) }} />
      <span className="truncate">{token.theme ? token.name : tokenShort(token.name)}</span>
    </Tag>
  );
}

/**
 * Hex input with a swatch, plus a Tokens list: picking a token makes the draft
 * that token (written by name, with its import); typing a hex makes it a literal.
 */
export function ColorField({ id, label, value, live, onChange, onLink, trailing, now, empty }: {
  id: string;
  label: string;
  value: ColorDraft;
  /** The source's colour. */
  live: ColorDraft;
  onChange(next: ColorDraft): void;
  /** The edit that puts a project colour in the place of [live], when that is written out here. */
  onLink?: (token: string) => ImplementedOperation;
  trailing?: ReactNode;
  /** The colour the app paints while none is written here. */
  now?: string;
  /** Shown in the empty field. */
  empty?: string;
}) {
  const tokens = useEditor((s) => s.tokens);
  const [open, setOpen] = useState(false);
  const current = value.token ? tokens.find((t) => t.name === value.token) : undefined;
  const changed = !sameDraft(value, live);
  const problem = changed && !value.token ? colorProblem(value.hex ?? "") : undefined;
  const keys = useValueField({ changed, problem, restore: () => onChange(live) });
  const hex = (value.token ? current?.value : value.hex || now) ?? "";
  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <span className="w-16 shrink-0 text-[13px] text-muted-foreground">{label}</span>
        <label className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-md border border-border-strong" title={`Pick ${label.toLowerCase()}`}>
          <span aria-hidden className="absolute inset-0" style={{ background: swatchOf(hex) }} />
          <input
            type="color"
            aria-label={`Pick ${label.toLowerCase()}`}
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={swatchOf(hex).toLowerCase()}
            onChange={(e) => onChange({ hex: repainted(hex, e.target.value) })}
          />
        </label>
        <div className={cn("flex h-7 min-w-0 flex-1 items-center rounded-md border border-input-border bg-input focus-within:border-ring", problem && "border-destructive")}>
          {value.token ? (
            <span className="flex min-w-0 flex-1 items-center gap-1 pl-2">
              <TokenName name={value.token} token={current} />
              <button
                type="button"
                className="ml-auto flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={`Use a fixed ${label.toLowerCase()}`}
                title="Use this colour itself, no longer the shared one"
                onClick={() => onChange({ hex: current?.value ?? "#FF000000" })}
              >
                <span aria-hidden className="codicon codicon-close text-[11px]!" />
              </button>
            </span>
          ) : (
            <input
              {...problemProps(id, problem)}
              {...keys}
              aria-label={label}
              value={value.hex}
              placeholder={empty ?? inherited(now) ?? "#RRGGBB"}
              onChange={(e) => onChange({ hex: e.target.value.trim().toUpperCase() })}
              className="h-full w-full min-w-0 bg-transparent px-2 font-mono text-[12px] uppercase outline-none placeholder:normal-case placeholder:text-faint"
            />
          )}
          {tokens.length > 0 && (
            <button
              type="button"
              aria-expanded={open}
              aria-label={`${label} tokens`}
              title="Colour tokens of this package"
              onClick={() => setOpen(!open)}
              className={cn(
                "mr-0.5 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground",
                open && "bg-accent text-foreground",
              )}
            >
              <span aria-hidden className="codicon codicon-link text-[13px]!" />
            </button>
          )}
        </div>
        {trailing}
      </div>
      <FieldNote id={id} text={problem} className="ml-[72px]" />
      {!value.token && value.hex && <MatchLine label={label} hex={value.hex} changed={changed} onLink={onLink} onPick={(token) => onChange({ token })} />}
      {open && (
        <div role="listbox" aria-label={`${label} tokens`} className="ml-[72px] overflow-hidden rounded-md border border-border-strong bg-input py-1">
          {tokens.map((t) => (
            <TokenRow
              key={t.name}
              token={t}
              selected={t.name === value.token}
              onClick={() => {
                onChange({ token: t.name });
                setOpen(false);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function TokenName({ name, token }: { name: string; token?: ColorTokenInfo }) {
  const title = useTokenTitle(token ?? { name });
  return <span title={token ? title : name} className="truncate font-mono text-[12px] text-primary">{tokenShort(name)}</span>;
}

/** What a token is, where it is defined and how often it is used. */
function useTokenTitle(token: ColorTokenInfo): string {
  const uses = useColorUses(token.name);
  if (token.theme) return `${token.name}: from the app theme`;
  const where = token.file ? `, defined in ${token.file.split(/[\\/]/).pop()}:${token.line}` : "";
  return `${token.name} = ${token.value ? shortColor(token.value) : (token.valueText ?? "?")}${where}${uses ? ` · ${uses}` : ""}`;
}

/**
 * A colour written out that is also one of the project's: says so, and links
 * it. As an edit of its own when it is what the code has now, else as the
 * value that is being typed.
 */
function MatchLine({ label, hex, changed, onLink, onPick }: { label: string; hex: string; changed: boolean; onLink?: (token: string) => ImplementedOperation; onPick(token: string): void }) {
  const tokens = useEditor((s) => s.tokens);
  const busy = useEditor((s) => s.busy);
  const requestApply = useEditor((s) => s.requestApply);
  const value = argbOf(hex);
  const matches = value ? tokens.filter((t) => !t.theme && t.value && argbOf(t.value) === value) : [];
  if (matches.length === 0 || (!changed && !onLink)) return null;
  const names = matches.map((t) => tokenShort(t.name));
  return (
    <p aria-label={`${label} match`} className="ml-[72px] flex flex-wrap items-center gap-x-1.5 text-[11px] text-muted-foreground">
      <span>
        <span className="font-mono">{shortColor(hex)}</span> · matches {names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]}
      </span>
      {matches.map((t, i) => (
        <span key={t.name} className="flex items-center gap-1.5">
          <span aria-hidden>·</span>
          <button
            type="button"
            disabled={busy}
            aria-label={`Link ${label.toLowerCase()} to ${t.name}`}
            title={`Uses ${t.name} here instead, so this follows when that colour changes`}
            onClick={() => (changed || !onLink ? onPick(t.name) : requestApply(onLink(t.name)))}
            className="cursor-pointer text-primary hover:underline disabled:cursor-default disabled:opacity-50"
          >
            {matches.length > 1 ? `Link ${names[i]}` : "Link"}
          </button>
        </span>
      ))}
    </p>
  );
}

/** One token in the picker: swatch, name, value. */
function TokenRow({ token, selected, onClick }: { token: ColorTokenInfo; selected: boolean; onClick(): void }) {
  const title = useTokenTitle(token);
  return (
    <button
      type="button"
      title={title}
      aria-label={`Use ${token.name}`}
      aria-pressed={selected}
      onClick={onClick}
      className={cn("flex h-7 w-full cursor-pointer items-center gap-2 px-2 text-left text-[12px] hover:bg-accent", selected && "bg-selected text-selected-foreground")}
    >
      <span className="size-3.5 shrink-0 rounded border border-black/20" style={{ background: token.theme ? "conic-gradient(#888,#ccc,#888)" : swatchOf(token.value) }} />
      <span className="min-w-0 flex-1 truncate font-mono">{token.theme ? token.name : tokenShort(token.name)}</span>
      {token.value && <span className="shrink-0 font-mono text-[11px] text-muted-foreground">{shortColor(token.value)}</span>}
    </button>
  );
}

export const colorDraftValid = (d: ColorDraft) => (d.token ? true : isHex(d.hex ?? ""));
const plain = (d: ColorDraft) => d.token ?? argbOf(d.hex ?? "") ?? d.hex?.toUpperCase();
/** The same colour, however it is written: `c67c4e` is `#FFC67C4E`. */
export const sameDraft = (a: ColorDraft, b: ColorDraft) => plain(a) === plain(b);

/** "Edit token value": the literal at the token's definition, changed for every use (previewed first). */
export function TokenValueEditor({ token, onChange, value, live }: { token: ColorTokenInfo; value: string; live: string; onChange(next: string): void }) {
  const changed = (argbOf(value) ?? value) !== (argbOf(live) ?? live);
  const uses = useColorUses(token.name);
  const problem = changed ? colorProblem(value) : undefined;
  const keys = useValueField({ changed, problem, restore: () => onChange(live) });
  const id = `token-${token.name}`;
  return (
    <div className="ml-[72px] space-y-1">
    <div className="flex items-center gap-1.5 rounded-md border border-dashed border-border-strong px-2 py-1 text-[11px]">
      <span className="text-muted-foreground">Edit <span className="font-mono text-foreground">{tokenShort(token.name)}</span></span>
      <input
        type="color"
        aria-label={`Pick ${token.name} value`}
        className="h-5 w-6 shrink-0 cursor-pointer rounded-sm border border-input-border bg-input p-0"
        value={swatchOf(value).toLowerCase()}
        onChange={(e) => onChange(repainted(value, e.target.value))}
      />
      <input
        {...problemProps(id, problem)}
        {...keys}
        aria-label={`${token.name} value`}
        value={value}
        onChange={(e) => onChange(e.target.value.trim().toUpperCase())}
        className="h-5 w-24 min-w-0 rounded-sm border border-input-border bg-input px-1 font-mono uppercase outline-none focus:border-ring"
      />
      {uses && <span className="min-w-0 truncate text-muted-foreground" title={uses}>{uses}</span>}
    </div>
    <FieldNote id={id} text={problem} />
    </div>
  );
}
