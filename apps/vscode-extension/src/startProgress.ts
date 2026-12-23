/** The last step. Nothing comes after it: Chrome reports `app.started` before `app.debugPort`. */
export const LAST_START_STEP = "Waiting for the first picture…";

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
