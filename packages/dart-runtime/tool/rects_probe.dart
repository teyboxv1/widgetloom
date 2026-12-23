// Phase 4 experiment: global widget rectangles.
//
//   dart run tool/rects_probe.dart <ws-uri> [adb-device]
//
// Prints evaluation timings and the rects of project widgets. With a device
// id it also cross-checks them against Flutter itself: it turns on the
// inspector's on-device select mode, taps the centre of each rect with adb,
// and compares the widget Flutter reports for that tap with the deepest
// project widget whose rect contains the point.
import 'dart:async';
import 'dart:io';

import 'package:dart_runtime/src/inspector.dart';

Future<void> main(List<String> args) async {
  final flags = args.where((a) => a.startsWith('--')).toSet();
  args = args.where((a) => !a.startsWith('--')).toList();
  final inspector = await InspectorClient.connect(Uri.parse(args[0]));
  await inspector.waitForFirstFrameRasterized();
  if (flags.contains('--reload')) stdout.writeln(await inspector.hotReloadViaVmService());
  if (flags.contains('--swipe')) {
    // Scroll the list by roughly 1.5 rows' worth of an unaligned distance.
    await Process.run('adb', ['-s', args[1], 'shell', 'input', 'swipe', '670', '2400', '670', '2130', '400']);
    await Future<void>.delayed(const Duration(seconds: 1));
  }
  final root = await inspector.summaryTree();
  final nodes = root.walk().where((n) => n.valueId != null).toList();
  final ids = [for (final n in nodes) n.valueId!];

  late GlobalLayout layout;
  final times = <int>[];
  for (var i = 0; i < 6; i++) {
    final w = Stopwatch()..start();
    layout = await inspector.globalRects(ids);
    times.add(w.elapsedMilliseconds);
  }
  final rootSize = (await inspector.layout(root.valueId!))['size'] as Map;
  stdout.writeln('nodes: ${ids.length}, rects: ${layout.rects.length}');
  stdout.writeln('evaluate ms: ${times.join(', ')}');
  stdout.writeln('view: physical ${layout.physicalWidth}x${layout.physicalHeight}, '
      'dpr ${layout.devicePixelRatio}, root logical ${rootSize['width']}x${rootSize['height']}');
  stdout.writeln('root rect: ${layout.rects[root.valueId]?.box}');

  String fmt(List<double> r) => r.map((v) => v.toStringAsFixed(1)).join(', ');
  for (final n in nodes.where((n) => n.createdByLocalProject)) {
    final r = layout.rects[n.valueId];
    final loc = n.location;
    stdout.writeln('${n.type.padRight(18)} ${loc == null ? '' : '${loc.line}:${loc.column}'.padRight(7)} '
        '${r == null ? 'no box' : 'box [${fmt(r.box)}] visible [${fmt(r.visible)}]'}');
  }

  if (args.length > 1) await _crossCheck(inspector, args[1], nodes, layout);
  await inspector.dispose();
}

Future<void> _crossCheck(InspectorClient inspector, String device,
    List<WidgetNode> nodes, GlobalLayout layout) async {
  final local = nodes.where((n) => n.createdByLocalProject && n.location != null).toList();
  bool contains(List<double> r, double x, double y) =>
      r[2] > 0 && r[3] > 0 && x >= r[0] && y >= r[1] && x < r[0] + r[2] && y < r[1] + r[3];
  WidgetNode? deepestAt(double x, double y) {
    WidgetNode? best;
    var bestDepth = -1;
    for (final n in local) {
      final r = layout.rects[n.valueId];
      if (r == null || !contains(r.visible, x, y)) continue;
      final depth = n.ancestors.length;
      if (depth > bestDepth) (best, bestDepth) = (n, depth);
    }
    return best;
  }

  await inspector.listenToVmStreams();
  await inspector.setSelectMode(true);
  var pass = 0, total = 0;
  try {
    // Leaf-ish project widgets that are fully visible.
    final targets = local.where((n) {
      final r = layout.rects[n.valueId]?.visible;
      return r != null && r[2] > 4 && r[3] > 4 && n.children.every((c) => !c.createdByLocalProject);
    }).take(16);
    for (final n in targets) {
      final r = layout.rects[n.valueId]!.visible;
      final x = r[0] + r[2] / 2, y = r[1] + r[3] / 2;
      final expected = deepestAt(x, y)!;
      final event = inspector.deviceSelections.first.timeout(const Duration(seconds: 5));
      final dpr = layout.devicePixelRatio;
      await Process.run('adb', ['-s', device, 'shell', 'input', 'tap', '${(x * dpr).round()}', '${(y * dpr).round()}']);
      final Map<String, Object?> got;
      try {
        got = await event;
      } on TimeoutException {
        stdout.writeln('tap ${n.type} at (${x.toStringAsFixed(0)}, ${y.toStringAsFixed(0)}): no event');
        total++;
        continue;
      }
      final loc = expected.location!;
      final ok = got['line'] == loc.line && got['column'] == loc.column;
      total++;
      if (ok) pass++;
      stdout.writeln('tap ${n.type} at (${x.toStringAsFixed(0)}, ${y.toStringAsFixed(0)}) → '
          'Flutter ${got['line']}:${got['column']}, rects ${expected.type} ${loc.line}:${loc.column} ${ok ? 'OK' : 'MISMATCH'}');
      await Future<void>.delayed(const Duration(milliseconds: 300));
    }
  } finally {
    await inspector.setSelectMode(false);
  }
  stdout.writeln('cross-check: $pass/$total taps agree with Flutter');
}
