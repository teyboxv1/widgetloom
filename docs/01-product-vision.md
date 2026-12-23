# 01 — Product Vision

## What it is

Widgetloom is a visual development extension for **Cursor and VS Code**. Developers use it to edit **existing** Flutter applications through a Figma-like interface, and it changes the underlying Dart source code automatically.

The app stays a normal Flutter project. Developers keep their existing:

- architecture and folder structure
- state management (Riverpod, Bloc, Provider, …)
- dependencies and navigation
- Git workflow (Widgetloom edits read like hand-written commits)

## What it is NOT

- Not a new-app builder like FlutterFlow. It has no proprietary project format.
- Not an HTML imitation of Flutter widgets.
- Not a cloud service. Everything runs on the developer's machine.

## Target workflow

```
┌──────────────┬───────────────────────┬──────────────────────┐
│ Widget Tree  │   Live Flutter canvas │  Properties          │
│              │                       │                      │
│ Scaffold     │   ┌───────────────┐   │  Padding: 16         │
│  └ Column    │   │Inspection Form│   │  Width:  Auto        │
│    ├ Text    │   │ Serial number │   │  Height: 48          │
│    ├ Field   │   │ [ Submit ]    │   │  Color:  Theme       │
│    └ Button◄─┼───┤  selected     │   │                      │
│              │   └───────────────┘   │                      │
├──────────────┴───────────────────────┴──────────────────────┤
│ lib/screens/inspection_form.dart                            │
│ + padding: const EdgeInsets.all(16),                        │
└─────────────────────────────────────────────────────────────┘
        Edit → AST transformation → hot reload → real file updated
```

## Product goal

Developers change padding, layout, color, size and alignment by direct manipulation. The **real Dart file** gets a small diff, and hot reload shows the result straight away.

## The first milestone (not a pretty UI)

> A source-mapped button has its padding changed from 12 to 20. The running app shows the change. Nothing else in the source changes.

Until that works end to end, nothing else matters.
