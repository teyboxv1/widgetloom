import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, type MenuEntry } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { cn, isTyping } from "@/lib/utils";
import { openPalette } from "../../insertion/InsertPalette";
import { matches } from "../../shortcuts/registry";
import { useView, type Tool } from "../../state/view";
import { useEditor, wantedId } from "../../store";
import { send } from "../../vscode";
import { useShortcuts } from "../Shortcuts";

const tools: { tool: Tool; icon: string; label: string; key: string; tooltip: string }[] = [
  { tool: "select", icon: "inspect", label: "Select", key: "V", tooltip: "Select and edit widgets on the canvas" },
  { tool: "pan", icon: "move", label: "Pan", key: "H", tooltip: "Drag to move around the canvas (or hold Space, or drag with the middle button)" },
  { tool: "interact", icon: "play", label: "Interact", key: "Shift+V", tooltip: "Use the app: clicks become taps inside the running app, and the editing overlay is hidden" },
];

function useToolShortcuts() {
  const setTool = useView((s) => s.setTool);
  const togglePanel = useView((s) => s.togglePanel);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const run = (fn: () => void) => {
        e.preventDefault();
        fn();
      };
      if (matches("tool.select", e)) run(() => setTool("select"));
      else if (matches("tool.interact", e)) run(() => setTool("interact"));
      else if (matches("tool.pan", e)) run(() => setTool("pan"));
      else if (matches("view.sidebar", e)) run(() => togglePanel("left"));
      else if (matches("view.inspector", e)) run(() => togglePanel("right"));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setTool, togglePanel]);
}

/** The Widgetloom mark: a canvas frame with a selected layer. Our own shape, not Flutter's logo. */
function Logo() {
  return (
    <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" className="shrink-0">
      <defs>
        <linearGradient id="fc-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4aa8ff" />
          <stop offset="1" stopColor="#1683ff" />
        </linearGradient>
      </defs>
      <path d="M13.5 2 4 11.5l3 3L19.5 2z" fill="url(#fc-logo)" />
      <path d="M13.5 11 8.75 15.75 13.5 20.5h6L14.75 15.75 19.5 11z" fill="#1683ff" opacity="0.85" />
    </svg>
  );
}

const Divider = () => <div aria-hidden className="mx-2 h-5 w-px bg-border" />;

/** Select / Pan / Interact as one segmented control. */
function ToolSwitch() {
  const tool = useView((s) => s.tool);
  const setTool = useView((s) => s.setTool);
  return (
    <div role="group" aria-label="Tools" className="flex h-8 items-center rounded-lg border border-border-strong bg-input p-0.5">
      {tools.map((t) => (
        <Tooltip
          key={t.tool}
          content={
            <>
              {t.tooltip}
              <kbd className="ml-1.5 font-sans text-[#9ca8b8]">{t.key}</kbd>
            </>
          }
        >
          <button
            type="button"
            aria-label={t.label}
            aria-pressed={tool === t.tool}
            onClick={() => setTool(t.tool)}
            className={cn(
              "flex h-[26px] cursor-pointer items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:text-foreground",
              tool === t.tool && "bg-primary text-primary-foreground hover:text-primary-foreground",
            )}
          >
            <span aria-hidden className={`codicon codicon-${t.icon} text-[15px]!`} />
            <span className="max-[1180px]:hidden">{t.label}</span>
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

export function Toolbar() {
  const connection = useEditor((s) => s.connection);
  const busy = useEditor((s) => s.busy);
  const { entries, cursor } = useEditor((s) => s.history);
  const runCommand = useEditor((s) => s.runCommand);
  const previewFirst = useEditor((s) => s.previewBeforeApply);
  const several = useEditor((s) => !!s.several);
  const selected = useEditor((s) => !!wantedId(s)) && !several;
  const packageName = useEditor((s) => s.projectSymbols?.packageName);
  const panels = useView((s) => s.panels);
  const togglePanel = useView((s) => s.togglePanel);
  const narrow = useView((s) => s.narrow);
  const drawer = useView((s) => s.drawer);
  const componentsOpen = useEditor((s) => s.components.open);
  useToolShortcuts();

  const connected = connection.mode !== "none";
  const launched = connection.mode === "launched";
  const target = connection.deviceId ?? connection.debugSession;
  const state = connection.busy ? "busy" : connected ? "connected" : "off";
  const stateText = connection.busy ?? (launched ? "Running" : connected ? `Attached${connection.debugSession ? ` to ${connection.debugSession}` : ""}` : "Not connected");
  const leftOpen = narrow ? drawer === "left" : !panels.left.collapsed;
  const rightOpen = narrow ? drawer === "right" : !panels.right.collapsed;

  const runtimeItems: MenuEntry[] = [
    {
      label: "Select on device",
      icon: "target",
      checked: !!connection.deviceSelect,
      hint: "Tap a widget in the app to select it here",
      onSelect: () => send({ kind: "command", command: "toggleDeviceSelect" }),
    },
    { label: "Refresh widget tree", icon: "refresh", disabled: !!connection.busy, onSelect: () => send({ kind: "command", command: "refresh" }) },
    {
      label: "Hot restart",
      icon: "debug-restart",
      disabled: !launched || busy || !!connection.busy,
      hint: launched ? "Rebuilds from main() and resets state" : "Started by another tool: restart it from your debugger",
      onSelect: () => runCommand("hotRestart"),
    },
    "separator",
    { label: launched ? "Stop app" : "Disconnect", icon: launched ? "debug-stop" : "debug-disconnect", onSelect: () => send({ kind: "command", command: "stopApp" }) },
  ];

  const moreItems: MenuEntry[] = [
    // The button for it has no room in a narrow window.
    ...(connected ? [] : [{ label: "Connect to running app…", icon: "plug", disabled: !!connection.busy, onSelect: () => send({ kind: "command", command: "connect" }) }, "separator"] satisfies MenuEntry[]),
    {
      label: "Review code before applying",
      checked: previewFirst,
      hint: previewFirst ? "Every edit shows its code first" : "Edits apply directly",
      onSelect: () => send({ kind: "setPreviewBeforeApply", enabled: !previewFirst }),
    },
    {
      label: componentsOpen ? "Back to main canvas" : "Component canvas",
      icon: "preview",
      hint: componentsOpen ? undefined : "Your @Preview widgets, one cell each",
      onSelect: () => send({ kind: "command", command: componentsOpen ? "closeComponentCanvas" : "openComponentCanvas" }),
    },
    "separator",
    { label: "Keyboard shortcuts", icon: "keyboard", shortcut: "?", onSelect: () => useShortcuts.getState().setOpen(true) },
  ];

  return (
    <header role="toolbar" aria-label="Widgetloom" className="relative flex h-12 shrink-0 items-center border-b border-border bg-toolbar px-3">
      <div className="flex min-w-0 flex-1 items-center">
        <span className="flex items-center gap-2 text-[15px] font-bold tracking-tight">
          <Logo />
          <span className="max-[1280px]:hidden">Widgetloom</span>
        </span>
        {packageName && (
          <span className="flex min-w-0 items-center max-[640px]:hidden">
            <Divider />
            <span className="truncate text-[13px] font-medium" title={`Package ${packageName}`}>
              {packageName}
            </span>
          </span>
        )}
        <Divider />
        <Tooltip content={selected ? "Insert a widget next to the selection" : several ? "Select only one widget: the palette inserts next to it" : "Select a widget first: the palette inserts next to it"}>
          <Button variant="outline" size="sm" disabled={!selected} onClick={() => openPalette()} aria-label="Insert" aria-keyshortcuts="I">
            <span aria-hidden className="codicon codicon-add text-[14px]!" />
            <span className="max-[1100px]:hidden">Insert</span>
          </Button>
        </Tooltip>
      </div>

      <ToolSwitch />

      <div className="flex min-w-fit flex-1 items-center justify-end gap-0.5">
        <div role="group" aria-label="History" className="flex items-center gap-0.5">
          <IconButton
            icon="discard"
            label="Undo"
            tooltip={cursor > 0 ? `Undo: ${entries[cursor - 1].label}` : "Nothing to undo"}
            shortcut="Ctrl+Z"
            disabled={!busy && cursor === 0}
            onClick={() => runCommand("undo")}
          />
          <IconButton
            icon="redo"
            label="Redo"
            tooltip={cursor < entries.length ? `Redo: ${entries[cursor].label}` : "Nothing to redo"}
            shortcut="Ctrl+Shift+Z"
            disabled={!busy && cursor >= entries.length}
            onClick={() => runCommand("redo")}
          />
        </div>
        <Divider />
        {connected ? (
          <>
            <Menu
              label="Runtime"
              items={runtimeItems}
              trigger={(open) => (
                <span
                  title={stateText}
                  className={cn("flex h-7 max-w-48 items-center gap-2 rounded-md px-2 text-[13px] font-medium hover:bg-accent", open && "bg-accent")}
                >
                  <span
                    aria-label={stateText}
                    role="img"
                    className={cn("h-2 w-2 shrink-0 rounded-full", state === "connected" && "bg-success", state === "busy" && "animate-pulse bg-warning")}
                  />
                  <span className="truncate max-[560px]:hidden">{target ?? stateText}</span>
                  <span aria-hidden className="codicon codicon-chevron-down text-[12px]! text-muted-foreground" />
                </span>
              )}
            />
            <IconButton
              icon="refresh"
              label="Refresh"
              tooltip="Refresh: show your saved code and the app as it is now"
              disabled={!!connection.busy}
              align="end"
              onClick={() => send({ kind: "command", command: "refresh" })}
            />
          </>
        ) : (
          <div className="flex items-center gap-1.5">
            <span className="mr-1 flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <span role="img" aria-label={stateText} className={cn("h-2 w-2 rounded-full", state === "busy" ? "animate-pulse bg-warning" : "border border-muted-foreground")} />
              <span className="max-[1280px]:hidden">{stateText}</span>
            </span>
            <Button size="sm" disabled={!!connection.busy} onClick={() => send({ kind: "command", command: "startApp" })} aria-label="Start Flutter App">
              Start<span className="max-[900px]:hidden">&nbsp;Flutter App</span>
            </Button>
            <Button size="sm" variant="secondary" className="max-[900px]:hidden" disabled={!!connection.busy} onClick={() => send({ kind: "command", command: "connect" })}>
              Connect…
            </Button>
          </div>
        )}
        <Divider />
        <Menu label="More actions" items={moreItems} trigger={(open) => <span className={cn("flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground", open && "bg-accent")}><span aria-hidden className="codicon codicon-ellipsis" /></span>} />
        <IconButton icon="layout-sidebar-left" label="Toggle sidebar" pressed={leftOpen} align="end" onClick={() => togglePanel("left")} />
        <IconButton icon="layout-sidebar-right" label="Toggle properties panel" pressed={rightOpen} align="end" onClick={() => togglePanel("right")} />
      </div>
    </header>
  );
}
