import { useEffect, type ReactNode } from "react";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils";
import { NARROW_WIDTH, useView, type Side } from "../../state/view";
import { Canvas } from "../Canvas";
import { CanvasStrips } from "../status/CanvasStrips";
import { PropertiesPanel } from "../PropertiesPanel";
import { Sidebar } from "../../sidebar/Sidebar";
import { Splitter } from "./Splitter";


function PropertiesContent() {
  return (
    <div data-pane="design" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <PropertiesPanel />
    </div>
  );
}

/** Not a stacking context, so that a strip can lie over a drawer. */
function CanvasSection() {
  return (
    <section aria-label="Canvas" className="relative min-h-0 min-w-0 flex-1">
      <Canvas />
      <CanvasStrips />
    </section>
  );
}

const panelInfo: Record<Side, { label: string; icon: string; content: () => ReactNode }> = {
  left: { label: "Sidebar", icon: "list-tree", content: () => <Sidebar /> },
  right: { label: "Properties", icon: "settings", content: PropertiesContent },
};

/** Follows the window width into the view store. */
function useNarrowWindow() {
  const setNarrow = useView((s) => s.setNarrow);
  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < NARROW_WIDTH);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, [setNarrow]);
}

/** Small window: an icon rail per side, and the open panel as a drawer over the canvas. */
function Rail({ side }: { side: Side }) {
  const drawer = useView((s) => s.drawer);
  const setDrawer = useView((s) => s.setDrawer);
  const info = panelInfo[side];
  return (
    <nav aria-label={`${info.label} rail`} className={cn("flex w-9 shrink-0 flex-col items-center gap-1 bg-panel py-1", side === "left" ? "border-r" : "border-l", "border-border")}>
      <IconButton
        icon={info.icon}
        label={info.label}
        tooltip={`${info.label} (the window is narrow, so it opens over the canvas)`}
        pressed={drawer === side}
        align={side === "left" ? "start" : "end"}
        onClick={() => setDrawer(drawer === side ? undefined : side)}
      />
    </nav>
  );
}

function Drawer({ side }: { side: Side }) {
  const width = useView((s) => s.panels[side].width);
  const strip = useView((s) => s.strip);
  const setDrawer = useView((s) => s.setDrawer);
  const info = panelInfo[side];
  const Content = info.content;
  const close = () => setDrawer(undefined);
  return (
    <aside
      aria-label={info.label}
      className={cn(
        "absolute top-0 z-30 flex min-h-0 flex-col bg-panel shadow-xl",
        side === "left" ? "left-9 border-r" : "right-9 border-l",
        "border-border",
      )}
      // Ends above a strip, so nothing in it is hidden.
      style={{ width: `min(${width}px, calc(100% - 5rem))`, bottom: strip }}
      onKeyDown={(e) => {
        // Esc closes the drawer when nothing inside used it (a search field clearing itself stops it).
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.stopPropagation();
          close();
        }
      }}
    >
      {side === "left" ? (
        <Sidebar onClose={close} />
      ) : (
        <>
          <div className="absolute top-2 right-2 z-10">
            <IconButton icon="close" label="Close panel" align="end" onClick={close} />
          </div>
          <Content />
        </>
      )}
    </aside>
  );
}

/** Sidebar (layers, screens, components, theme) | canvas | inspector, with resizable and collapsible sidebars; drawers in a small window. */
export function Workspace() {
  useNarrowWindow();
  const left = useView((s) => s.panels.left);
  const right = useView((s) => s.panels.right);
  const narrow = useView((s) => s.narrow);
  const drawer = useView((s) => s.drawer);

  if (narrow) {
    return (
      <main className="relative flex min-h-0 flex-1">
        <Rail side="left" />
        <CanvasSection />
        <Rail side="right" />
        {drawer && <Drawer side={drawer} />}
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1">
      {!left.collapsed && (
        <>
          <aside aria-label="Sidebar" className="flex min-h-0 shrink-0 flex-col border-r border-border bg-panel" style={{ width: left.width }}>
            <Sidebar />
          </aside>
          <Splitter side="left" label="Resize sidebar" />
        </>
      )}
      <CanvasSection />
      {!right.collapsed && (
        <>
          <Splitter side="right" label="Resize properties panel" />
          <aside aria-label="Properties" className="flex min-h-0 shrink-0 flex-col border-l border-border bg-panel" style={{ width: right.width }}>
            <PropertiesContent />
          </aside>
        </>
      )}
    </main>
  );
}
