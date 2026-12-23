import type { AppState, StalePicture } from "@widgetloom/protocol";

const POSITIONS = "Widget positions may be old too.";

/** What to tell somebody who looks at a picture the app is no longer keeping up to date. */
export function staleText(reason: StalePicture["reason"], state: AppState | undefined, detail?: string): string {
  switch (reason) {
    case "hidden":
      // The browser and the system report these alike, so no single one can be named.
      if (state?.platform === "web") {
        return `The app's window is minimised, covered by another window or behind another tab, so it isn't being drawn and this picture is old. Restore the app's window. ${POSITIONS}`;
      }
      return state?.platform === "android" || state?.platform === "ios"
        ? `The app is not in front on the device, so it isn't being drawn and this picture is old. Bring the app to the front. ${POSITIONS}`
        : `The app's window is minimised or hidden, so it isn't being drawn and this picture is old. Restore the app's window. ${POSITIONS}`;
    case "noAnswer":
      return `The app hasn't sent a new picture, so this one may be old. Check that the app is running and its window is visible. ${POSITIONS}`;
    case "failed":
      return `The app couldn't send a new picture, so this one may be old${detail ? ` (${detail})` : ""}.`;
    case "layout":
      return `The app didn't say where its widgets are now, so the outlines on this picture may be in the wrong place${detail ? ` (${detail})` : ""}.`;
  }
}
