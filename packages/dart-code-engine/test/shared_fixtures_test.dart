import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// What the engine does, as files the TypeScript tests read too:
///
/// - `line_diffs.json`: `diffOfEdits` gives the same diff as `unifiedDiff`;
/// - `engine_edits.json`: `mapOffset` follows widgets through these edits;
/// - `palette_code.json`: the insert palette shows the code written here.
///
/// After a deliberate change, run with `FC_WRITE_FIXTURES=1` and review them.
void main() {
  final engine = TransformEngine(validateSemantics: false);
  tearDownAll(engine.dispose);

  void check(String name, Object? value) {
    final file = File(p.join('test', 'fixtures', name));
    final text = '${const JsonEncoder.withIndent('  ').convert(value)}\n';
    if (Platform.environment['FC_WRITE_FIXTURES'] == '1') file.writeAsStringSync(text);
    expect(file.readAsStringSync().replaceAll('\r\n', '\n'), text);
  }

  Future<TransformResult> run(String content, String find, Map<String, Object?> operation, {String? child}) async {
    final r = await engine.compute(TransformRequest(
      file: p.join('test', 'fixtures', 'lib', 'fixture_tokens.dart'), // only its place matters: the text is given
      offset: content.indexOf(find),
      operation: VisualOperation.fromJson({...operation, if (child != null) 'childOffset': content.indexOf(child)}),
      content: content,
    ));
    expect(r.ok, isTrue, reason: r.error?.message);
    return r;
  }

  test('line_diffs.json', () {
    String numbered(int n, [Map<int, String> changed = const {}]) =>
        [for (var i = 1; i <= n; i++) ?(changed.containsKey(i) ? changed[i] : 'line $i')].map((l) => l.isEmpty ? '' : '$l\n').join();
    final texts = {
      'one line changed': (numbered(5), numbered(5, {3: 'three'})),
      'two distant lines': (numbered(30), numbered(30, {4: 'four', 25: 'twenty-five'})),
      'two near lines share a hunk': (numbered(10), numbered(10, {4: 'four', 7: 'seven'})),
      'lines added': (numbered(5), numbered(5, {3: 'line 3\nnew\nnewer'})),
      'lines removed': (numbered(9), numbered(9, {3: '', 4: ''})),
      'first and last line': (numbered(9), numbered(9, {1: 'first', 9: 'last'})),
      'a wrapped widget': (
        "Column(\n  children: [\n    Text(\n      'a',\n    ),\n  ],\n)\n",
        "Column(\n  children: [\n    Center(\n      child: Text(\n        'a',\n      ),\n    ),\n  ],\n)\n",
      ),
      'a line moved': ('a\nb\nc\nd\ne\n', 'b\nc\nd\na\ne\n'),
      'repeated lines': ('),\n),\n),\n', '),\nx,\n),\n'),
      'from empty': ('', 'a\nb\n'),
      'to empty': ('a\nb\n', ''),
      'no line break at the end': ('a\nb', 'a\nc'),
      'CRLF': ('a\r\nb\r\nc\r\n', 'a\r\nB\r\nc\r\n'),
      'nothing changed': ('a\nb\n', 'a\nb\n'),
      'more changes than are compared': (
        [for (var i = 0; i < 700; i++) 'old $i\n'].join(),
        [for (var i = 0; i < 700; i++) i == 350 ? 'old 350\n' : 'new $i\n'].join(),
      ),
    };
    check('line_diffs.json', [
      for (final MapEntry(key: name, value: (before, after)) in texts.entries)
        () {
          final diff = unifiedDiff(before, after, path: 'a.dart', context: 1);
          final count = countLines(before, after);
          return {'name': name, 'before': before, 'after': after, 'removed': count.removed, 'added': count.added, 'diff': diff};
        }(),
    ]);
  });

  test('a diff is right, shortest, and counts the lines it shows', () {
    final random = Random(9);
    for (var round = 0; round < 400; round++) {
      List<String> lines() => [for (var i = random.nextInt(14); i > 0; i--) 'abcd'[random.nextInt(4)]];
      final (a, b) = (lines(), lines());
      final (before, after) = (a.map((l) => '$l\n').join(), b.map((l) => '$l\n').join());
      final changes = lineChanges(before, after);
      final rebuilt = <String>[];
      var at = 0;
      for (final c in changes) {
        rebuilt.addAll(a.sublist(at, c.start));
        expect(rebuilt.length, c.newStart);
        expect(a.sublist(c.start, c.start + c.removed.length), c.removed);
        rebuilt.addAll(c.added);
        at = c.start + c.removed.length;
      }
      expect(rebuilt..addAll(a.sublist(at)), b);

      final common = List.generate(a.length + 1, (_) => List.filled(b.length + 1, 0));
      for (var i = a.length - 1; i >= 0; i--) {
        for (var j = b.length - 1; j >= 0; j--) {
          common[i][j] = a[i] == b[j] ? common[i + 1][j + 1] + 1 : max(common[i + 1][j], common[i][j + 1]);
        }
      }
      final count = countLines(before, after);
      expect(count, (removed: a.length - common[0][0], added: b.length - common[0][0]));
      final shown = unifiedDiff(before, after).split('\n').skip(2);
      expect(shown.where((l) => l.startsWith('-')).length, count.removed);
      expect(shown.where((l) => l.startsWith('+')).length, count.added);
    }
  });

  test('engine_edits.json', () async {
    String page(String children) => '''
import 'package:flutter/material.dart';

Widget build(BuildContext context) => Row(
  children: [
    Column(
      children: [
        $children
      ],
    ),
    Column(children: [Text('other')]),
  ],
);
''';
    const long = "Text('long', style: TextStyle(fontSize: 13, color: Color(0xFFC67C4E), fontWeight: FontWeight.w600))";
    const card = "Padding(\n          padding: EdgeInsets.all(8),\n          child: Column(\n"
        "            children: [\n              Text('title'),\n              Text('body'),\n            ],\n          ),\n        )";
    final plain = page("Text('first'),\n        // The card.\n        $card,\n        Text('last'),");
    final longLines = page("Text('first'),\n        $long,\n        Text('last'),");
    final oneLine = page("Text('first'), Padding(padding: EdgeInsets.all(8), child: Text('in')), Text('last')");
    final all = <String, (String, String, Map<String, Object?>, String?)>{
      'wrap': (plain, 'Padding(', {'type': 'wrapWidget', 'wrapper': 'Center'}, null),
      'wrap in a list': (plain, 'Padding(', {'type': 'wrapWidget', 'wrapper': 'Column'}, null),
      'wrap a long line': (longLines, "Text('long'", {'type': 'wrapWidget', 'wrapper': 'Padding'}, null),
      'unwrap': (plain, 'Padding(', {'type': 'unwrapWidget'}, null),
      'unwrap on one line': (oneLine, 'Padding(', {'type': 'unwrapWidget'}, null),
      'insert': (plain, 'Column(', {'type': 'insertWidget', 'template': 'FilledButton', 'index': 1}, null),
      'insert into one line': (oneLine, 'Column(', {'type': 'insertWidget', 'template': 'ListTile', 'index': 1}, null),
      'move a card': (plain, "Column(children: [Text('other')", {'type': 'moveWidget', 'targetIndex': 1}, 'Padding('),
      'move a long line': (longLines, "Column(children: [Text('other')", {'type': 'moveWidget', 'targetIndex': 0}, "Text('long'"),
      'move the last one': (longLines, "Column(children: [Text('other')", {'type': 'moveWidget', 'targetIndex': 1}, "Text('last'"),
      'delete': (plain, 'Padding(', {'type': 'deleteWidget'}, null),
      'hide': (longLines, "Text('long'", {'type': 'setVisible', 'visible': false}, null),
      'opacity': (longLines, "Text('long'", {'type': 'setOpacity', 'value': 0.5}, null),
      'add an argument': (longLines, "Text('first'", {'type': 'setTextLayout', 'maxLines': 1}, null),
    };
    final out = <Object?>[];
    for (final MapEntry(key: name, value: (before, target, operation, child)) in all.entries) {
      final r = await run(before, target, operation, child: child);
      final after = r.newContent!;
      // Where each named Text is in both texts; -1 when it is gone.
      final follow = {
        for (final m in RegExp(r"Text\(\s*'(\w+)'").allMatches(before))
          '${m.start}': after.indexOf(RegExp("Text\\(\\s*'${m[1]}'")),
      };
      out.add({
        'name': name,
        'before': before,
        'edits': [for (final e in r.edits) e.toJson()],
        'follow': follow,
        if (r.selectAfter case final s?) 'selectAfter': {'line': s.line, 'column': s.column},
      });
    }
    check('engine_edits.json', out);
  });

  test('palette_code.json', () async {
    const child = "Text('A widget too long to be written on the same line as what is around it')";
    const wrapped = '''
import 'package:flutter/material.dart';

Widget w() => Column(
  children: [
    $child,
  ],
);
''';
    const list = '''
import 'package:flutter/material.dart';

Widget w() => Column(
  children: [
    A(),
  ],
);
''';
    const scaffold = '''
import 'package:flutter/material.dart';

Widget w() => Scaffold(
  body: A(),
);
''';
    /// The lines [r] adds, moved to the margin, as one snippet.
    String written(TransformResult r, String content) {
      final after = r.newContent!;
      final lines = [
        for (final c in lineChanges(content, after)) ...c.added,
      ];
      final indent = lines.first.length - lines.first.trimLeft().length;
      final text = lines.map((l) => l.substring(min(indent, l.length - l.trimLeft().length))).join('\n');
      return text.endsWith(',') ? text.substring(0, text.length - 1) : text;
    }

    const wrappers = [
      'Padding', 'Center', 'Align', 'SizedBox', 'Container', 'Expanded', 'Flexible', 'Row', 'Column', 'Stack', //
      'SingleChildScrollView',
    ];
    const templates = [
      'SizedBoxHeight', 'SizedBoxWidth', 'Spacer', 'Container', 'Text', 'Icon', 'Divider', 'Placeholder', 'FilledButton', //
      'OutlinedButton', 'TextButton', 'TextField', 'Switch', 'Slider', 'Checkbox', 'Radio', 'ListTile', 'Card', 'Chip',
      'ExpansionTile', 'TabBar', 'NavigationBar', 'FloatingActionButton',
    ];
    final inWidget = RegExp(r'Text\(\s*' "'A widget[^']*'" r',?\s*\)');
    String wrapCode(TransformResult r) {
      final after = r.newContent!;
      final from = after.indexOf('[\n    ') + 6;
      return after.substring(from, after.lastIndexOf(',\n  ],')).replaceAll('\n    ', '\n').replaceFirst(inWidget, '…');
    }

    final stack = wrapped.replaceFirst('Column', 'Stack');
    check('palette_code.json', {
      'wrap': {
        for (final w in wrappers) w: wrapCode(await run(wrapped, 'Text(', {'type': 'wrapWidget', 'wrapper': w})),
        'Positioned': wrapCode(await run(stack, 'Text(', {'type': 'wrapWidget', 'wrapper': 'Positioned'})),
      },
      'insert': {
        for (final t in templates)
          t: switch (t) {
            'NavigationBar' || 'FloatingActionButton' =>
              written(await run(scaffold, 'Scaffold(', {'type': 'insertWidget', 'template': t, 'index': 0}), scaffold),
            _ => written(await run(list, 'Column(', {'type': 'insertWidget', 'template': t, 'index': 1}), list),
          },
      },
    });
  });
}
