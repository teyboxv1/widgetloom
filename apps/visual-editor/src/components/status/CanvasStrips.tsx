import { useEffect, useRef } from "react";
import { isQuiet, useEditor } from "../../store";
import { useView } from "../../state/view";
import { Notice } from "./Notice";
import { ReviewStrip } from "./ReviewStrip";

/**
 * The code under review and the last refusal or error, over the bottom of the
 * canvas. They float: the canvas keeps its size, zoom and position when one
 * comes or goes. How much they cover is in the view store, so that the hint,
 * the zoom controls and a drawer stay above them and every widget can be
 * panned clear of them.
 */
export function CanvasStrips() {
  const status = useEditor((s) => s.status);
  const setStrip = useView((s) => s.setStrip);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStrip(el.offsetHeight));
    ro.observe(el);
    return () => {
      ro.disconnect();
      setStrip(0);
    };
  }, [setStrip]);
  return (
    // Above a drawer too: in a small window that lies over the canvas.
    <div ref={ref} data-testid="canvas-strips" className="absolute inset-x-0 bottom-0 z-[35] bg-toolbar shadow-popover">
      <ReviewStrip />
      {status && !isQuiet(status) && <Notice status={status} />}
    </div>
  );
}
