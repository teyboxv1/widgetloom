import 'dart:convert';
import 'dart:io';

import 'package:analyzer/source/line_info.dart';
import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;

/// One directory of test/fixtures/cases: an input, an operation, and what to expect.
class GoldenCase {
  GoldenCase(this.dir)
      : spec = jsonDecode(File(p.join(dir, 'op.json')).readAsStringSync()) as Map<String, Object?> {
    inputPath = p.join(dir, spec['input'] as String? ?? 'input.dart');
    input = File(inputPath).readAsStringSync();
  }

  final String dir;
  final Map<String, Object?> spec;
  late final String inputPath;
  late final String input;

  String get name => p.basename(dir);
  bool get refused => spec['expectError'] != null;
  Map<String, Object?> get expect => (spec['expect'] as Map).cast();

  static List<GoldenCase> all() => [
        for (final d in Directory(p.join('test', 'fixtures', 'cases')).listSync().whereType<Directory>()) GoldenCase(d.path),
      ]..sort((a, b) => a.name.compareTo(b.name));

  /// The case's operation. [content] is the input in another layout; the
  /// widgets are then found in it by [locate] instead of by the search text.
  TransformRequest request({String? content, int Function(int offset)? locate}) {
    final text = content ?? input;
    final at = locate ?? (int offset) => offset;
    final operation = {...(spec['operation'] as Map).cast<String, Object?>()};
    // Reorder cases name the child by a search string instead of an offset.
    if (operation.remove('childFind') case final String find) operation['childOffset'] = at(offsetOf(input, find));
    // Placements name the on-screen children by search string (`text#2` is
    // its second occurrence); a `for` item repeats, null is built elsewhere.
    if (operation['placement'] case final Map placement when placement['childrenFind'] != null) {
      final info = LineInfo.fromContent(text);
      List<int> location(String find) {
        final l = info.getLocation(at(offsetOf(input, find)));
        return [l.lineNumber, l.columnNumber];
      }

      operation['placement'] = {
        'side': placement['side'],
        'child': placement['child'],
        'children': [
          for (final find in placement['childrenFind'] as List)
            if (find == null) null else location(find as String),
        ],
      };
    }
    // The other widgets of an edit of several, by search string too.
    if (operation.remove('siblingsFind') case final List finds) {
      final info = LineInfo.fromContent(text);
      operation['siblings'] = [
        for (final find in finds)
          if (info.getLocation(at(offsetOf(input, find as String))) case final l) [l.lineNumber, l.columnNumber],
      ];
    }
    // Component inserts name the declaring file relative to the case.
    if (operation.remove('libraryPath') case final String library) {
      operation['libraryUri'] = p.toUri(p.absolute(dir, library)).toString();
    }
    return TransformRequest(
      file: inputPath,
      offset: at(offsetOf(input, (spec['target'] as Map)['find'] as String)),
      operation: VisualOperation.fromJson(operation),
      content: content,
    );
  }
}

int offsetOf(String input, String find) {
  final parts = find.split('#');
  final nth = parts.length > 1 ? int.tryParse(parts.last) : null;
  final text = nth == null ? find : parts.first;
  var at = input.indexOf(text);
  for (var n = 1; n < (nth ?? 1); n++) {
    at = input.indexOf(text, at + 1);
  }
  if (at < 0) throw StateError('not found in the input: $find');
  return at;
}
