import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/golden_case.dart';

/// Golden tests: `input.dart` + `op.json` -> `expected.dart` (byte-exact), or
/// a typed refusal. Also asserts the diff is minimal and reversible.
void main() {
  final engine = TransformEngine();
  tearDownAll(engine.dispose);

  for (final c in GoldenCase.all()) {
    final GoldenCase(:spec, :input, :inputPath) = c;
    final dir = Directory(c.dir);

    test('${c.name}: ${spec['description']}', () async {
      final result = await engine.compute(c.request());

      if (spec['expectError'] case final String code) {
        expect(result.ok, isFalse, reason: 'expected refusal $code');
        expect(result.error!.code, code, reason: result.error!.message);
        expect(File(inputPath).readAsStringSync(), input,
            reason: 'refusal must leave the file untouched');
        return;
      }

      expect(result.ok, isTrue, reason: result.error?.toString());
      final expected =
          File(p.join(dir.path, 'expected.dart')).readAsStringSync();
      expect(result.newContent, expected, reason: 'golden mismatch');

      final want = (spec['expect'] as Map)['changedLines'] as int;
      expect(result.changedLines, want,
          reason: 'the diff must remove and add $want line(s):\n${result.diff}');
      expect(RegExp('^[-+](?![-+]{2} )', multiLine: true).allMatches(result.diff).length, want,
          reason: 'the count is the lines the diff shows:\n${result.diff}');
      expect(result.errorsAfter, lessThanOrEqualTo(result.errorsBefore!),
          reason: 'edit must not add analyzer errors');

      if ((spec['expect'] as Map)['selectAfterFind'] case final String find) {
        // Flutter reports a call behind its `const`.
        final at = expected.indexOf(find) + (find.startsWith('const ') ? 'const '.length : 0);
        final before = expected.substring(0, at);
        final line = '\n'.allMatches(before).length + 1;
        final column = at - (before.lastIndexOf('\n') + 1) + 1;
        expect(result.selectAfter, (line: line, column: column),
            reason: 'the moved child must stay selectable at its new location');
      }

      // Component operations (S7) write other files too: `expected_<name>` beside the case.
      final others = {for (final f in result.otherFiles) p.basename(f.path): f};
      final wantOthers = (spec['expectOther'] as List?)?.cast<String>() ?? const [];
      expect(others.keys.toSet(), wantOthers.toSet(), reason: 'other files written');
      for (final name in wantOthers) {
        final want = File(p.join(dir.path, 'expected_$name')).readAsStringSync();
        expect(others[name]!.newContent, want, reason: 'golden mismatch in $name');
      }
      if ((spec['expect'] as Map)['callSites'] case final int n) {
        expect(result.callSites, n, reason: 'call sites updated');
      }

      final undo = reverseEdits(input, result.edits);
      expect(applyEdits(result.newContent!, undo), input,
          reason: 'reverse edits must restore the original byte for byte');

      expect(File(inputPath).readAsStringSync(), input,
          reason: 'compute must never write');
    });
  }
}
