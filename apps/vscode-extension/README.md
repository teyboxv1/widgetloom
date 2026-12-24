# Widgetloom: Visual Editor for Flutter

**Click it. Change it. It's in your code.**

Click any widget in your running Flutter app, change it visually, and Widgetloom writes a small, clean edit to your own Dart file.

![Editing a Flutter app with Widgetloom](https://raw.githubusercontent.com/teyboxv1/widgetloom/main/docs/media/widgetloom-demo.gif)

> **Beta, Windows only for now.** Keep your project in Git and look over the changes.

## Why Widgetloom

- **Works on the app you already have.** Nothing to import, export or rebuild.
- **Writes real Dart.** It changes only the lines it needs, and leaves the rest of your file alone.
- **Shows your real app.** The canvas is your running app, not an imitation.
- **Stays on your computer.** No account, no telemetry, no server.

## What you can do

- **See opacity and most colors change as you drag**, before any code is written.
- **Edit** size, spacing, colors, text, corners, shadows and layout.
- **Type over text** right on the canvas.
- **Insert, move, wrap and delete** widgets, including several at once.
- **Check the code first**, if you like, before each change is written.
- **Undo** any change, one step at a time.

## Get started in a minute

1. Open your Flutter project in VS Code or Cursor.
2. Press **Ctrl+Shift+P** and run **Widgetloom: Start Flutter App**.
3. Pick **Chrome**, then click any widget.

Already running your app? Use **Widgetloom: Connect to Running App**.

## Requirements

Windows (64-bit) and Flutter 3.44 or newer.

Widgetloom looks for Flutter in the `widgetloom.flutterSdkPath` setting, then `dart.flutterSdkPath`, `FLUTTER_ROOT` and `PATH`.

## Good to know

- With Chrome, keep the app's window open. A minimised window stops drawing, so the canvas can't update.
- Some values can't be edited visually, for example ones your code calculates. Widgetloom tells you why.

## Questions

**Is it like FlutterFlow?** No. FlutterFlow builds apps in its own online editor. Widgetloom edits the Flutter project you already have, in your own editor.

**Will it mess up my code?** Each change is a small edit that you can review first and undo. If Widgetloom can't change something safely, it tells you why and leaves it alone.

**Does it use AI?** No. The same change always gives the same code.

**Is it free?** Yes, including for paid work. The source code is public under the [PolyForm Shield licence](https://polyformproject.org/licenses/shield/1.0.0): you can use and change it, but not to build a competing product.

Found a problem or missing something? [Tell me on GitHub](https://github.com/teyboxv1/widgetloom/issues).

Widgetloom is an independent project. It isn't made or endorsed by Google. Flutter and the related logo are trademarks of Google LLC.
