import 'dart:convert';
import 'dart:io';

import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;

/// Spike S2: launch -> VM Service -> inspector tree with creationLocation ->
/// layout -> screenshots -> hot reload. Writes evidence to --out.
///
///   dart run dart_runtime:fc_runtime --project <app> --device <id> --out <dir>
Future<void> main(List<String> args) async {
  String opt(String name, String fallback) {
    final i = args.indexOf('--$name');
    return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
  }

  final project = p.absolute(opt('project', '../../examples/flutter_test_app'));
  final device = opt('device', 'emulator-5554');
  final out = Directory(p.absolute(opt('out', '../../planning/evidence/sprint0/s2')))
    ..createSync(recursive: true);
  final logSink = File(p.join(out.path, 'daemon.log')).openWrite();
  var logClosed = false;
  void log(String line) {
    if (!logClosed) logSink.writeln(line);
  }
  final report = <String, Object?>{};
  void step(String s) => stdout.writeln('[S2] $s');

  final versionRun = await Process.run(
      Platform.isWindows ? 'flutter.bat' : 'flutter', ['--version', '--machine'],
      runInShell: Platform.isWindows);
  report['flutterVersion'] = jsonDecode(versionRun.stdout as String);

  step('flutter run --machine -d $device');
  final launch = Stopwatch()..start();
  final session = await FlutterRunSession.start(
      projectDir: project, deviceId: device, log: log);
  report['launch'] = {
    'appId': session.appId,
    'wsUri': session.wsUri.toString(),
    'msUntilAppStarted': launch.elapsedMilliseconds,
  };
  step('app.debugPort wsUri=${session.wsUri}');

  final inspector = await InspectorClient.connect(session.wsUri);
  try {
    await inspector.waitForFirstFrameRasterized();
    await Future<void>.delayed(const Duration(milliseconds: 800));
    final exts = await inspector.extensions();
    report['isolateId'] = inspector.isolateId;
    report['serviceExtensions'] = exts;
    report['widgetCreationTracked'] = await inspector.isWidgetCreationTracked();
    step('${exts.length} service extensions; creation tracked = '
        '${report['widgetCreationTracked']}');

    final treeWatch = Stopwatch()..start();
    final tree = await inspector.summaryTree();
    final all = tree.walk().toList();
    final local = all.where((n) => n.createdByLocalProject).toList();
    report['summaryTree'] = {
      'msToFetch': treeWatch.elapsedMilliseconds,
      'nodes': all.length,
      'localNodes': local.length,
      'localNodesWithCreationLocation':
          local.where((n) => n.location != null).length,
    };
    File(p.join(out.path, 'widget_tree.txt')).writeAsStringSync(tree.dump());
    File(p.join(out.path, 'widget_records.json')).writeAsStringSync(
        const JsonEncoder.withIndent('  ')
            .convert([for (final n in local) n.toRecord()]));
    step('summary tree: ${all.length} nodes, ${local.length} local');

    final button = local.firstWhere((n) => n.type == 'ElevatedButton');
    final padding = button.ancestors.firstWhere((n) => n.type == 'Padding');
    report['button'] = {
      'valueId': button.valueId,
      'creationLocation': button.location?.toJson(),
      'parentPadding': {
        'valueId': padding.valueId,
        'creationLocation': padding.location?.toJson(),
      },
    };

    final layout = await inspector.layout(padding.valueId!);
    report['paddingLayout'] = {
      'size': layout['size'],
      'parentData': layout['parentData'],
      'constraints': layout['constraints'],
      'keys': layout.keys.toList()..sort(),
    };
    step('Padding size ${layout['size']} parentData ${layout['parentData']}');

    final tiles = local.where((n) => n.type == 'ListTile').toList();
    report['listViewBuilderItems'] = {
      'instances': tiles.length,
      'distinctValueIds': tiles.map((n) => n.valueId).toSet().length,
      'distinctCreationLocations':
          tiles.map((n) => n.location.toString()).toSet().toList(),
    };

    await inspector.call('ext.flutter.inspector.setSelectionById',
        {'arg': button.valueId!, 'objectGroup': 'widgetloom-sel'});
    final selected = await inspector.call(
        'ext.flutter.inspector.getSelectedSummaryWidget',
        {'objectGroup': 'widgetloom-sel'});
    report['setSelectionById'] = {
      'selectedType': selected is Map ? selected['widgetRuntimeType'] : null,
      'selectedLocation': selected is Map ? selected['creationLocation'] : null,
    };

    final adbWatch = Stopwatch()..start();
    final adbPng = await adbScreencap(device);
    final adbMs = adbWatch.elapsedMilliseconds;
    File(p.join(out.path, 'screenshot_adb.png')).writeAsBytesSync(adbPng);
    final rootLayout = await inspector.layout(tree.valueId!);
    final rootSize = (rootLayout['size'] as Map?)?.cast<String, Object?>();
    final w = double.parse('${rootSize?['width'] ?? 400}');
    final h = double.parse('${rootSize?['height'] ?? 800}');
    final insWatch = Stopwatch()..start();
    final insPng = await inspector.widgetScreenshot(tree.valueId!,
        width: w, height: h, maxPixelRatio: 3);
    final insMs = insWatch.elapsedMilliseconds;
    if (insPng != null) {
      File(p.join(out.path, 'screenshot_inspector.png')).writeAsBytesSync(insPng);
    }
    Object? flutterScreenshot;
    try {
      final r = await inspector.service.callMethod('_flutter.screenshot');
      flutterScreenshot = 'available (${r.json?.keys.toList()})';
    } catch (e) {
      flutterScreenshot = 'not available: ${e.toString().split('\n').first}';
    }
    report['screenshots'] = {
      'adb': {'ms': adbMs, 'pixels': pngSize(adbPng).toString(), 'bytes': adbPng.length},
      'inspector': {
        'ms': insMs,
        'pixels': insPng == null ? null : pngSize(insPng).toString(),
        'bytes': insPng?.length,
        'logicalRootSize': '$w x $h',
      },
      '_flutter.screenshot': flutterScreenshot,
    };
    step('screenshots: adb ${adbMs}ms, inspector ${insMs}ms');

    final reloadWatch = Stopwatch()..start();
    final reload = await session.hotReload(reason: 'fc-s2-probe');
    report['hotReload'] = {
      'ms': reloadWatch.elapsedMilliseconds,
      'response': reload,
    };
    step('hot reload: ${reload['result']} in ${reloadWatch.elapsedMilliseconds}ms');

    final tree2 = await inspector.summaryTree();
    final padding2 = tree2
        .walk()
        .firstWhere((n) => n.location?.toString() == padding.location.toString());
    report['valueIdAcrossReload'] = {
      'before': padding.valueId,
      'after': padding2.valueId,
      'stable': padding.valueId == padding2.valueId,
    };
  } finally {
    await inspector.dispose();
    await session.stop();
    logClosed = true;
    await logSink.close();
  }

  final reportFile = File(p.join(out.path, 's2_report.json'))
    ..writeAsStringSync(const JsonEncoder.withIndent('  ').convert(report));
  step('report written to ${reportFile.path}');
}
