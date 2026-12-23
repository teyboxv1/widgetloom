import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/source/line_info.dart';
import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/scratch_package.dart';

/// Lists that mix plain widgets with `for`, `if` and spread entries: every
/// plain widget is moved to, and a new one inserted at, every place next to
/// every widget on screen, for every number of widgets the blocks can show.
/// The engine only sees what the running app reports. It may refuse; it must
/// never pick another place than the one on screen, and never change a block.
void main() {
  // Order and text are checked here; the goldens check semantics too.
  final engine = TransformEngine(validateSemantics: false);
  late Directory pkg;
  setUpAll(() => pkg = scratchPackage('list_blocks'));
  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  String file(String children, {String host = 'Column'}) => '''
import 'package:flutter/material.dart';

Widget helper() => Text('helper');
final shared = Text('shared');

Widget build(bool on, List<String> names) {
  return $host(
    children: $children,
  );
}
''';

  // Entry text -> the constructors it can show, by search string; null for a
  // widget built elsewhere. Plain entries show exactly theirs.
  final layouts = <String, List<(String, List<List<String?>>)>>{
    'Home': [
      ('Text(\'a\')', [['Text(\'a\')']]),
      ('SizedBox(height: 8)', [['SizedBox(']]),
      ('for (final n in names) Text(n)', [[], ['Text(n)'], ['Text(n)', 'Text(n)']]),
    ],
    'two blocks next to each other': [
      ('Text(\'a\')', [['Text(\'a\')']]),
      ('for (final n in names) Text(n)', [[], ['Text(n)', 'Text(n)']]),
      ('if (on) Text(\'yes\') else ...[Text(\'no\'), Icon(Icons.add)]', [['Text(\'yes\')'], ['Text(\'no\')', 'Icon(']]),
      ('Text(\'b\')', [['Text(\'b\')']]),
    ],
    'helpers and spreads': [
      ('Text(\'a\')', [['Text(\'a\')']]),
      ('helper()', [[null]]),
      ('...names.map(Text.new)', [[], [null], [null, null]]),
      ('if (on) Text(\'on\')', [[], ['Text(\'on\')']]),
      ('shared', [[null]]),
      ('Text(\'b\')', [['Text(\'b\')']]),
    ],
    'blocks at both ends': [
      ('if (on) helper()', [[], [null]]),
      ('Text(\'a\')', [['Text(\'a\')']]),
      ('Text(\'b\')', [['Text(\'b\')']]),
      ('for (final n in names) helper()', [[], [null], [null, null]]),
    ],
  };

  final formats = <String, String Function(List<String>)>{
    'one per line, trailing comma': (e) => '[\n${e.map((x) => '      $x,\n').join()}    ]',
    'one per line, no trailing comma': (e) => '[\n${e.map((x) => '      $x').join(',\n')}\n    ]',
    'one line': (e) => '[${e.join(', ')}]',
    'comments': (e) => '[\n${[for (final (i, x) in e.indexed) '      // Above $i.\n      $x, // after $i\n'].join()}    ]',
    'comments and blank lines, CRLF': (e) =>
        '[\n${[for (final (i, x) in e.indexed) '${i.isOdd ? '\n' : ''}      // Above $i.\n      $x,${i.isEven ? ' // after $i' : ''}\n'].join()}    ]'
            .replaceAll('\n', '\r\n'),
  };

  Iterable<List<List<String?>>> product(List<List<List<String?>>> options) sync* {
    if (options.isEmpty) {
      yield const [];
      return;
    }
    for (final first in options.first) {
      for (final rest in product(options.sublist(1))) {
        yield [first, ...rest];
      }
    }
  }

  for (final MapEntry(key: layoutName, value: layout) in layouts.entries) {
    for (final MapEntry(key: formatName, value: format) in formats.entries) {
      test('$layoutName, $formatName', () async {
        final texts = [for (final (text, _) in layout) text];
        var source = file(format(texts));
        if (source.contains('\r\n')) source = source.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
        final path = p.join(pkg.path, 'lib', 'case.dart');
        File(path).writeAsStringSync(source);
        final info = LineInfo.fromContent(source);
        final listStart = source.indexOf('children:');
        List<int> at(String find) {
          final l = info.getLocation(source.indexOf(find, listStart));
          return [l.lineNumber, l.columnNumber];
        }

        var done = 0;
        var refused = 0;
        Future<void> attempt(Map<String, Object?> op, List<String> want, String what) async {
          final r = await engine.compute(TransformRequest(
              file: path, offset: source.indexOf('Column('), operation: VisualOperation.fromJson(op)));
          if (!r.ok) {
            expect(r.error!.code, ErrorCode.unsupportedOperation, reason: '$what: ${r.error}');
            refused++;
            return;
          }
          done++;
          final after = r.newContent!;
          expect(_entries(after), want, reason: '$what\n$after');
          if (formatName.contains('comments')) {
            // Every entry still has its own comments, above and after it.
            for (final (i, text) in texts.indexed) {
              expect(after, contains('// Above $i.${source.contains('\r\n') ? '\r\n' : '\n'}      $text'), reason: what);
              if (source.contains('// after $i')) expect(after, matches(RegExp('${RegExp.escape(text)},? // after $i\\s')), reason: what);
            }
          }
          expect(applyEdits(after, reverseEdits(source, r.edits)), source, reason: '$what: undo');
          expect('\r\n'.allMatches(after).length, source.contains('\r\n') ? '\n'.allMatches(after).length : 0, reason: 'line endings');
        }

        for (final shown in product([for (final (_, options) in layout) options])) {
          // What is on screen, and which entry really made it.
          final screen = [for (final (entry, finds) in shown.indexed) for (final f in finds) (entry, f)];
          final children = [for (final (_, f) in screen) f == null ? null : at(f)];
          for (final side in ['before', 'after', 'end']) {
            for (var c = 0; c < (side == 'end' ? 1 : screen.length); c++) {
              final gap = side == 'end' ? texts.length : screen[c].$1 + (side == 'after' ? 1 : 0);
              final placement = side == 'end' ? {'side': side} : {'side': side, 'child': c, 'children': children};
              final where = '$side child $c of $shown';
              await attempt({'type': 'insertWidget', 'template': 'Text', 'index': 0, 'placement': placement},
                  [...texts]..insert(gap, "Text('New text')"), 'insert $where');
              for (final (entry, (text, _)) in layout.indexed) {
                final offset = source.indexOf(text, listStart);
                if (EntryKindProbe.isWidget(text)) {
                  final want = [...texts]
                    ..removeAt(entry)
                    ..insert(gap > entry ? gap - 1 : gap, text);
                  await attempt({'type': 'reorderChild', 'childOffset': offset, 'targetIndex': 0, 'placement': placement}, want,
                      'move $text $where');
                }
              }
            }
          }
        }
        expect(done, greaterThan(20));
        // Only widgets built elsewhere can be ambiguous.
        if (!texts.any((t) => t.contains('helper') || t.contains('names.map'))) expect(refused, 0);
      });
    }
  }

  test('items of a block are refused, naming the widget and the block', () async {
    final source = file('''[
      for (final n in names) Text(n),
      if (on) Icon(Icons.add),
      ...[Divider()],
      Padding(padding: EdgeInsets.zero, child: SizedBox()),
    ]''');
    final path = p.join(pkg.path, 'lib', 'items.dart');
    File(path).writeAsStringSync(source);
    Future<String> refusal(String find) async {
      final r = await engine.compute(TransformRequest(
          file: path,
          offset: source.indexOf('Column('),
          operation: VisualOperation.fromJson({'type': 'reorderChild', 'childOffset': source.indexOf(find), 'targetIndex': 0})));
      expect(r.ok, isFalse);
      return r.error!.message;
    }

    expect(await refusal('Text(n)'), startsWith('A `for` loop makes this Text'));
    expect(await refusal('Icon('), startsWith('An `if` in the code decides whether this Icon shows'));
    expect(await refusal('Divider('), startsWith('This Divider comes from a group of widgets'));
    expect(await refusal('SizedBox('), startsWith('This SizedBox is not written directly in the Column\'s list'));
  });

  group('child lists and the match with the screen (shared with packages/protocol)', () {
    final cases = (jsonDecode(File('test/fixtures/child_lists.json').readAsStringSync()) as List).cast<Map>();
    for (final c in cases) {
      test('${c['name']}', () async {
        final source = file((c['children'] as List).join('\n'));
        final path = p.join(pkg.path, 'lib', 'shared_case.dart');
        File(path).writeAsStringSync(source);
        final r = await engine.inspect(InspectRequest(file: path, offset: source.indexOf('Column(')));
        final list = r.childLists!.firstWhere((l) => (l['at'] as List).first == 7);
        expect(jsonDecode(jsonEncode(list)), c['list']);
        if (list['entries'] == null) return;
        final info = LineInfo.fromContent(source);
        for (final s in (c['screens'] as List).cast<Map>()) {
          final offsets = [
            for (final at in s['at'] as List)
              if (at is List) info.getOffsetOfLine((at[0] as int) - 1) + (at[1] as int) - 1 else null,
          ];
          expect(mapChildrenToEntries(entriesFromJson(list, info), offsets), s['entries'], reason: '$s');
        }
      });
    }
  });
}

abstract final class EntryKindProbe {
  static bool isWidget(String entry) => RegExp(r'^[A-Z]\w*\(').hasMatch(entry);
}

List<ListEntry> entriesFromJson(Map<String, Object?> list, LineInfo info) {
  int offset(int line, int column) => info.getOffsetOfLine(line - 1) + column - 1;
  return [
    for (final e in (list['entries'] as List).cast<Map>())
      if ((e['at'] as List).cast<int>() case [final line, final column, final endLine, final endColumn])
        (
          start: offset(line, column),
          end: offset(endLine, endColumn),
          kind: e['kind'] as String,
          local: e['kind'] == 'widget' || e['local'] == true,
        ),
  ];
}

/// The entries of the `children:` list in `build`, as written.
List<String> _entries(String source) {
  final unit = parseString(content: source).unit;
  final finder = _ListFinder();
  unit.accept(finder);
  return [for (final e in finder.list!.elements) source.substring(e.offset, e.end)];
}

class _ListFinder extends RecursiveAstVisitor<void> {
  ListLiteral? list;

  @override
  void visitListLiteral(ListLiteral node) => list ??= node;
}
