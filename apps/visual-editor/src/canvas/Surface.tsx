import type { Frame } from "@widgetloom/protocol";
import type { ReactNode } from "react";
import { liveVideo } from "../video";
import type { Size, View } from "./transform";

/**
 * The app picture at [view]. The box itself is sized and placed in CSS pixels
 * (no CSS transform), so anything inside that measures its on-screen rect,
 * like the overlay and the e2e pointer replay, sees the real geometry.
 */
export function Surface({
  view,
  size,
  live,
  frame,
  board,
  children,
}: {
  view: View;
  size: Size;
  live: boolean;
  frame?: Frame;
  /** The component canvas: a board for the preview cells instead of a device picture. */
  board?: boolean;
  children?: ReactNode;
}) {
  return (
    <div
      className={board ? "absolute overflow-visible" : "absolute rounded-[14px] shadow-popover"}
      style={{
        left: view.tx,
        top: view.ty,
        width: size.w * view.scale,
        height: size.h * view.scale,
      }}
    >
      {live ? (
        <canvas ref={(c) => liveVideo.attach(c)} aria-label="Live device video" className="absolute inset-0 h-full w-full rounded-[inherit] bg-black" />
      ) : (
        frame && (
          <img
            key={frame.frameId}
            alt="Running app"
            draggable={false}
            src={`data:image/png;base64,${frame.pngBase64}`}
            className="absolute inset-0 h-full w-full rounded-[inherit]"
          />
        )
      )}
      {children}
    </div>
  );
}
