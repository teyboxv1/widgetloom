# Widgetloom

**A visual editor for your existing Flutter app.** Click a widget in the running app, change it, and Widgetloom makes a small edit to your own Dart code. Hot reload shows the result.

> **Beta, Windows only for now.** Keep your project in Git and look over the changes, as you would with any new tool.

## What you can do

- **Select** a widget on the live canvas or in the Layers panel.
- **Edit** its size, spacing, colours, text and layout. You can also type over text right on the canvas.
- **Insert, move, wrap and delete** widgets, including several at once.
- **See the code first** if you want to: turn on "Code first" to approve each change before it is written.
- **Undo** any change, one step at a time.

Your code stays the only source of truth. There's no separate design file, and the rest of your code is left as it was.

## Get started

1. Open a Flutter project in VS Code or Cursor, and trust the folder.
2. Open the Command Palette (Ctrl+Shift+P) and run **Widgetloom: Start Flutter App**.
3. Pick a device, such as Chrome or an Android phone.

Already have the app running? Use **Widgetloom: Connect to Running App** instead.

## Requirements

- Windows (64-bit)
- Flutter 3.44 or newer (Dart 3.12)

Widgetloom looks for Flutter in the `widgetloom.flutterSdkPath` setting, then `dart.flutterSdkPath`, `FLUTTER_ROOT` and `PATH`.

## Good to know

- With Chrome, keep the app's window open. A minimised window stops drawing, so the canvas can't update.
- Some values can't be edited visually, for example ones your code calculates. Widgetloom tells you why.

## Privacy

Widgetloom runs on your computer. It has no accounts, no telemetry and no server.

## Licence

Widgetloom is source-available under the [PolyForm Shield License 1.0.0](https://polyformproject.org/licenses/shield/1.0.0). You can use it, including for paid work, and change it. You can't use it to offer a product that competes with it. Your own app and its code stay yours.

Widgetloom is an independent project. It isn't made or endorsed by Google. Flutter and the related logo are trademarks of Google LLC.
