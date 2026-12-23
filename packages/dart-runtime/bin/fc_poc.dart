import 'dart:convert';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;

/// Spike S3: select a runtime widget -> creationLocation -> AST edit ->
/// write -> dart analyze -> hot reload -> confirm the runtime changed.
///
///   dart run dart_runtime:fc_poc --select ElevatedButton --set-padding 20
///       [--project <app>] [--device <id>] [--out <dir>] [--keep]
///
/// Without --keep the edit is reverted (reverse edits + hot reload) at the
/// end, so the run is repeatable and the repo is left clean.
Future<void> main(List<String> args) async {
  String opt(String name, String fallback) {
    final i = args.indexOf('--$name');
    return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
  }

  final project = p.absolute(opt('project', '../../examples/flutter_test_app'));
  final device = opt('device', 'emulator-5554');
  final select = opt('select', 'ElevatedButton');
  final newPadding = double.parse(opt('set-padding', '20'));
  final keep = args.contains('--keep');
  final out = Directory(p.absolute(opt('out', '../../planning/evidence/sprint0/s3')))
    ..createSync(recursive: true);

  final logSink = File(p.join(out.path, 'daemon.log')).openWrite();
  var logClosed = false;
  final report = <String, Object?>{'select': select, 'setPadding': newPadding};
  final checks = <String, bool>{};
  void step(String s) => stdout.writeln('[S3] $s');

  final session = await FlutterRunSession.start(
    projectDir: project,
    deviceId: device,
    log: (l) {
      if (!logClosed) logSink.writeln(l);
    },
  );
  final inspector = await InspectorClient.connect(session.wsUri);
  final engine = TransformEngine();

  /// Re-finds the node by source location (valueIds change across reloads),
  /// returns its size and saves a framework screenshot of just that widget.
  Future<Map<String, Object?>> sizeAt(CreationLocation loc, String shot) async {
    final tree = await inspector.summaryTree();
    final node = tree.walk().firstWhere((n) =>
        n.location?.fileUri == loc.fileUri &&
        n.location?.line == loc.line &&
        n.location?.column == loc.column);
    final layout = await inspector.layout(node.valueId!);
    final size = (layout['size'] as Map).cast<String, Object?>();
    final png = await inspector.widgetScreenshot(node.valueId!,
        width: double.parse('${size['width']}'),
        height: double.parse('${size['height']}'),
        maxPixelRatio: 2);
    if (png != null) File(p.join(out.path, shot)).writeAsBytesSync(png);
    return size;
  }

  Future<void> settle() => Future<void>.delayed(const Duration(milliseconds: 800));

  try {
    await inspector.waitForFirstFrameRasterized();
    await settle();

    // 1. Select the runtime widget and find its parent Padding's source.
    final tree = await inspector.summaryTree();
    final target = tree
        .walk()
        .firstWhere((n) => n.createdByLocalProject && n.type == select);
    final padding = target.ancestors.firstWhere((n) => n.type == 'Padding');
    final loc = padding.location!;
    report['selected'] = {'type': target.type, 'location': '${target.location}'};
    report['paddingLocation'] = loc.toJson();
    step('selected $select @ ${target.location}; parent Padding @ $loc');

    final sizeBefore = await sizeAt(loc, 'padding_before.png');
    File(p.join(out.path, 'before.png'))
        .writeAsBytesSync(await adbScreencap(device));
    step('Padding size before: $sizeBefore');

    // 2. Engine: location -> AST node -> minimal edit (no write yet).
    final file = loc.filePath;
    final original = File(file).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: file,
      line: loc.line,
      column: loc.column,
      operation: SetPadding(EdgeValues.all(newPadding)),
      expectedSha256: sha256Of(original),
      workspaceRoot: project,
    ));
    if (!result.ok) throw StateError('engine refused: ${result.error}');
    report['engine'] = result.toJson()..remove('diff');
    File(p.join(out.path, 'engine_diff.patch')).writeAsStringSync(result.diff);
    step('engine matched ${result.target!.widgetType} at line '
        '${result.target!.line}; ${result.edits.length} edit(s), '
        '${result.changedLines} line(s), ${result.elapsedMs} ms');
    stdout.write(result.diff);

    // 3. Apply atomically (re-checks the hash), then analyze the file.
    final undo = TransformEngine.applyToDisk(result);
    final analyze = await Process.run(
        Platform.isWindows ? 'dart.bat' : 'dart', ['analyze', file],
        runInShell: Platform.isWindows);
    report['dartAnalyze'] = {
      'exitCode': analyze.exitCode,
      'output': '${analyze.stdout}'.trim(),
    };
    checks['dart analyze clean'] = analyze.exitCode == 0;
    step('dart analyze exit ${analyze.exitCode}');

    // 4. git diff must show exactly one changed line.
    final gitDiff = await Process.run(
        'git', ['diff', '--unified=0', '--', file], workingDirectory: project);
    final numstat = await Process.run(
        'git', ['diff', '--numstat', '--', file], workingDirectory: project);
    final diffText = '${gitDiff.stdout}';
    File(p.join(out.path, 'git_diff.patch')).writeAsStringSync(diffText);
    final stat = '${numstat.stdout}'.trim().split(RegExp(r'\s+'));
    report['gitDiffNumstat'] = '${numstat.stdout}'.trim();
    checks['git diff: exactly 1 line changed'] =
        stat.length >= 2 && stat[0] == '1' && stat[1] == '1';
    step('git diff --numstat: ${report['gitDiffNumstat']}');

    // 5. Hot reload and confirm the runtime changed.
    final reloadWatch = Stopwatch()..start();
    final reload = await session.hotReload(reason: 'fc-s3-edit');
    report['hotReload'] = {'ms': reloadWatch.elapsedMilliseconds, ...reload};
    checks['hot reload succeeded'] =
        (reload['result'] as Map?)?['code'] == 0;
    await settle();
    final sizeAfter = await sizeAt(loc, 'padding_after.png');
    File(p.join(out.path, 'after.png'))
        .writeAsBytesSync(await adbScreencap(device));
    final hBefore = double.parse('${sizeBefore['height']}');
    final hAfter = double.parse('${sizeAfter['height']}');
    final expectedDelta = (newPadding - 12) * 2;
    report['runtime'] = {
      'paddingSizeBefore': sizeBefore,
      'paddingSizeAfter': sizeAfter,
      'heightDelta': hAfter - hBefore,
      'expectedHeightDelta': expectedDelta,
    };
    checks['runtime size changed by expected amount'] =
        (hAfter - hBefore - expectedDelta).abs() < 0.01;
    step('Padding size after: $sizeAfter (height +${hAfter - hBefore}, '
        'expected +$expectedDelta)');

    // 6. Revert (default) and confirm the runtime and file are restored.
    if (!keep) {
      final edited = File(file).readAsStringSync();
      File(file).writeAsStringSync(applyEdits(edited, undo));
      checks['revert restores file byte for byte'] =
          File(file).readAsStringSync() == original;
      await session.hotReload(reason: 'fc-s3-revert');
      await settle();
      final sizeReverted = await sizeAt(loc, 'padding_reverted.png');
      (report['runtime'] as Map)['paddingSizeAfterRevert'] = sizeReverted;
      checks['runtime restored after revert'] =
          '${sizeReverted['height']}' == '${sizeBefore['height']}';
      final clean = await Process.run(
          'git', ['diff', '--numstat', '--', file], workingDirectory: project);
      checks['git clean after revert'] = '${clean.stdout}'.trim().isEmpty;
      step('reverted; Padding size $sizeReverted');
    }
  } finally {
    await engine.dispose();
    await inspector.dispose();
    await session.stop();
    logClosed = true;
    await logSink.close();
  }

  report['checks'] = checks;
  final passed = checks.values.every((v) => v);
  report['passed'] = passed;
  File(p.join(out.path, 's3_report.json'))
      .writeAsStringSync(const JsonEncoder.withIndent('  ').convert(report));
  step('checks:');
  checks.forEach((k, v) => step('  ${v ? 'PASS' : 'FAIL'}  $k'));
  step(passed ? 'S3 PASSED' : 'S3 FAILED');
  exitCode = passed ? 0 : 1;
}
