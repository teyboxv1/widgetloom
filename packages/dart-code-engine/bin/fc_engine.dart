import 'dart:convert';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';

const _usage = '''
Widgetloom engine (Sprint 0)

  fc_engine compute <request.json | -> Print the edits and diff (no write).
  fc_engine apply   <request.json | -> Compute, then write atomically.

Request: {"file": "...", "line": 1, "column": 1 | "offset": 0,
          "operation": {"type": "setPadding", "value": 20},
          "expectedSha256": "...optional...", "workspaceRoot": "...optional..."}
''';

Future<void> main(List<String> args) async {
  if (args.length != 2 || !{'compute', 'apply'}.contains(args[0])) {
    stderr.write(_usage);
    exitCode = 64;
    return;
  }
  final raw = args[1] == '-'
      ? await stdin.transform(utf8.decoder).join()
      : File(args[1]).readAsStringSync();

  Map<String, Object?> out;
  try {
    final request =
        TransformRequest.fromJson(jsonDecode(raw) as Map<String, Object?>);
    final result = await TransformEngine().compute(request);
    out = result.toJson();
    if (result.ok && args[0] == 'apply') {
      final undo = TransformEngine.applyToDisk(result);
      out['applied'] = true;
      out['reverseEdits'] = [for (final e in undo) e.toJson()];
    }
  } on EngineException catch (e) {
    out = {'ok': false, 'error': e.toJson()};
  }
  stdout.writeln(const JsonEncoder.withIndent('  ').convert(out));
  if (out['ok'] != true) exitCode = 1;
}
