import { useMemo } from "react";
import type { WidgetLayout } from "@widgetloom/protocol";
import { toRect } from "../geometry";
import { px } from "../overlays/layers";
import { useEditor } from "../store";
import { impactedWidgets, useTokenFocus } from "./tokenFocus";

/** Theme workspace: outlines the widgets on screen that read the focused colour token. */
export function ImpactLayer({ rects, scale }: { rects: Record<string, WidgetLayout>; scale: number }) {
  const tokenId = useTokenFocus((s) => s.tokenId);
  const sites = useEditor((s) => (tokenId ? s.projectSymbols?.colors.find((c) => c.id === tokenId)?.sites : undefined));
  const records = useEditor((s) => s.records);
  const ids = useMemo(() => impactedWidgets(records, sites), [records, sites]);
  if (!tokenId || ids.size === 0) return null;
  return (
    <>
      {[...ids].map((id) =>
        rects[id] ? (
          <div
            key={id}
            data-testid="impact-outline"
            className="pointer-events-none absolute rounded-[4px] border-2 border-dashed border-component bg-component/8"
            style={px(toRect(rects[id].box), scale)}
          />
        ) : null,
      )}
    </>
  );
}
