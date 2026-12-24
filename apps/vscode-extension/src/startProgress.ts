/** The last step. Nothing comes after it: Chrome reports `app.started` before `app.debugPort`. */
export const LAST_START_STEP = "Waiting for the first picture…";

/** The app runs but has drawn nothing for some seconds. A minimised window never does. */
export const NO_PICTURE_STEP = "Your app is running but not showing a picture yet. If its window is minimised, or another app is in front of it, bring it back.";

/** The app runs, but a busy computer has not let it describe its screen yet. */
export const SLOW_ANSWER_STEP = "Your app is running, but slow to answer. Still trying. Closing other programs can help.";

/**
 * The step an event of `flutter run` stands for, in plain words, while the
 * app starts. Anything else is only logged: it may hold paths.
 */
export function startStep(event: string, message?: string): string | undefined {
  switch (event) {
    case "app.start":
      return "Building your app…";
    case "app.debugPort":
      return "Connecting to your app…";
    case "app.started":
      return LAST_START_STEP;
    case "app.noPicture":
      return NO_PICTURE_STEP;
    case "app.progress":
      break;
    default:
      return undefined;
  }
  const text = message ?? "";
  if (/pub get|dependencies|packages/i.test(text)) return "Getting the packages your app uses…";
  if (/^Running Gradle/.test(text)) return "Building the Android app…";
  if (/Xcode|pod install/i.test(text)) return "Building the iOS or macOS app…";
  if (/^Install/.test(text)) return "Installing your app on the device…";
  if (/^(Building|Compiling|Launching)/.test(text)) return "Building your app…";
  if (/^Waiting for connection/.test(text)) return "Opening your app…";
  if (/^Syncing files/.test(text)) return "Sending your app to the device…";
  return undefined;
}
