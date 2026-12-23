// Lists the golden cases whose result differs from `expected*.dart` or
// `changedLines`. With --write and case names, writes those (review them after).
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;

import '../test/support/golden_case.dart';

Future<void> main(List<String> args) async {
  final write = args.contains('--write');
  final names = args.where((a) => !a.startsWith('--')).toSet();
  final engine = TransformEngine();
  for (final c in GoldenCase.all()) {
    if (c.refused || (names.isNotEmpty && !names.contains(c.name))) continue;
    final r = await engine.compute(c.request());
    if (!r.ok) {
      print('${c.name}: refused ${r.error}');
      continue;
    }
    final files = {'expected.dart': r.newContent!, for (final f in r.otherFiles) 'expected_${p.basename(f.path)}': f.newContent};
    for (final MapEntry(key: name, value: text) in files.entries) {
      final file = File(p.join(c.dir, name));
      final old = file.existsSync() ? file.readAsStringSync() : '';
      if (old == text) continue;
      print('=== ${c.name}/$name\n${unifiedDiff(old, text, path: name)}');
      if (write) file.writeAsStringSync(text);
    }
    final count = c.expect['changedLines'];
    if (count == r.changedLines) continue;
    print('${c.name}: changedLines $count -> ${r.changedLines} (-${r.lines.removed} +${r.lines.added})');
    if (write) {
      final op = File(p.join(c.dir, 'op.json'));
      op.writeAsStringSync(op.readAsStringSync().replaceFirst('"changedLines": $count', '"changedLines": ${r.changedLines}'));
    }
  }
  await engine.dispose();
}
