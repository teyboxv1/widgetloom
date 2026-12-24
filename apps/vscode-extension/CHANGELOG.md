# Changelog

## 0.2.0

- **Live changes:** opacity and most colors change in the running app as you drag, before any code is written.
- A slow computer no longer ends the connection while your app is starting. Widgetloom says that it's still trying.
- Starting an app waits if its window is minimised, instead of giving up, and says what to do.
- Closing VS Code or Cursor no longer leaves the app's processes running.
- **Refresh** now also loads code you saved in the editor, if Widgetloom started the app.
- Fixed a warning that the file had changed "in a way Widgetloom didn't see", which could stay on new changes.
- The padding guides no longer cover a widget while you change its color or opacity.
- The toolbar fits in narrow panels.

## 0.1.0

First beta, for Windows. The project was called FlutterCanvas before this version.

Settings that started with `fluttercanvas.` now start with `widgetloom.`, so set them again if you had changed them.
