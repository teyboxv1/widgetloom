import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/scratch_package.dart';

/// UX-015, the cases a table of layouts (formatting_test.dart) doesn't show:
/// comments, imports, and the project's own formatter settings.
void main() {
  final engine = TransformEngine(validateSemantics: false);
  late Directory pkg;
  setUpAll(() => pkg = scratchPackage('clean_code'));
  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  Future<TransformResult> edit(String before, String find, Map<String, Object?> operation, {String? child, String file = 'a.dart', Directory? package}) async {
    final r = await engine.compute(TransformRequest(
      file: p.join((package ?? pkg).path, 'lib', file),
      offset: before.indexOf(find),
      operation: VisualOperation.fromJson({...operation, if (child != null) 'childOffset': before.indexOf(child)}),
      content: before,
    ));
    expect(r.ok, isTrue, reason: r.error?.message);
    expect(applyEdits(r.newContent!, reverseEdits(before, r.edits)), before, reason: 'undo');
    return r;
  }

  /// [body] as the expression a function returns, with its lines two deeper.
  String page(String body, {String imports = "import 'package:flutter/material.dart';\n", String eol = '\n'}) =>
      '$imports\nWidget build() {\n  return $body;\n}\n'.replaceAll('\n', eol);

  setUp(() {
    for (final f in ['a.dart', 'b.dart']) {
      File(p.join(pkg.path, 'lib', f)).writeAsStringSync("import 'package:flutter/material.dart';\n");
    }
  });

  group('comments', () {
    const wrap = {'type': 'wrapWidget', 'wrapper': 'Center'};
    test('one above a list entry goes into the wrapper, above its widget', () async {
      final r = await edit(page("Column(\n    children: [\n      // The title.\n      // Two lines.\n      Text('a'),\n      Text('b'), // End.\n    ],\n  )"), "Text('a')", wrap);
      expect(r.newContent, page("Column(\n    children: [\n      Center(\n        // The title.\n        // Two lines.\n        child: Text('a'),\n      ),\n      Text('b'), // End.\n    ],\n  )"));
    });
    test('and into the list of a Row, Column or Stack', () async {
      final r = await edit(page("Column(\n    children: [\n      // The title.\n      Text('a'),\n    ],\n  )"), "Text('a')", {'type': 'wrapWidget', 'wrapper': 'Row'});
      expect(r.newContent, page("Column(\n    children: [\n      Row(\n        children: [\n          // The title.\n          Text('a'),\n        ],\n      ),\n    ],\n  )"));
    });
    test('one above `child:` stays above the widget', () async {
      final before = page("Padding(\n    padding: EdgeInsets.zero,\n    // The title.\n    child: Text('a'),\n  )");
      final after = page("Padding(\n    padding: EdgeInsets.zero,\n    child: Center(\n      // The title.\n      child: Text('a'),\n    ),\n  )");
      expect((await edit(before, "Text('a')", wrap)).newContent, after);
      expect((await edit(after, 'Center(', {'type': 'unwrapWidget'})).newContent, before);
    });
    test('unwrap in a list keeps both the comment of the wrapper and of the widget', () async {
      final r = await edit(page("Column(\n    children: [\n      // The box.\n      Center(\n        // The title.\n        child: Text('a'),\n      ),\n    ],\n  )"), 'Center(', {'type': 'unwrapWidget'});
      expect(r.newContent, page("Column(\n    children: [\n      // The box.\n      // The title.\n      Text('a'),\n    ],\n  )"));
    });
    test('move takes them along; the next widget keeps its own', () async {
      final r = await edit(
        page("Row(\n    children: [\n      Column(\n        children: [\n          // The title.\n          Text('a'),\n          // The body.\n          Text('b'),\n        ],\n      ),\n      Column(\n        children: [\n          // The end.\n          Text('c'),\n        ],\n      ),\n    ],\n  )"),
        "Column(\n        children: [\n          // The end.",
        {'type': 'moveWidget', 'targetIndex': 0},
        child: "Text('a')",
      );
      expect(r.newContent, page("Row(\n    children: [\n      Column(\n        children: [\n          // The body.\n          Text('b'),\n        ],\n      ),\n      Column(\n        children: [\n          // The title.\n          Text('a'),\n          // The end.\n          Text('c'),\n        ],\n      ),\n    ],\n  )"));
    });
    test('insert goes above the comment of the widget it lands before', () async {
      final r = await edit(page("Column(\n    children: [\n      Text('a'), // First.\n      // The body.\n      Text('b'),\n    ],\n  )"), 'Column(', {'type': 'insertWidget', 'template': 'Divider', 'index': 1});
      expect(r.newContent, page("Column(\n    children: [\n      Text('a'), // First.\n      Divider(),\n      // The body.\n      Text('b'),\n    ],\n  )"));
      expect(r.selectAfter, isNotNull);
    });
  });

  group('imports', () {
    Future<String> insert(String imports) async {
      final lib = Directory(p.join(pkg.path, 'lib', 'widgets'))..createSync();
      File(p.join(lib.path, 'badge.dart')).writeAsStringSync("import 'package:flutter/material.dart';\nclass Tag extends StatelessWidget {\n  const Tag({super.key});\n  Widget build(BuildContext context) => const Text('');\n}\n");
      final body = page("Column(\n    children: [\n      Text('a'),\n    ],\n  )", imports: imports);
      final r = await edit(body, 'Column(', {'type': 'insertWidget', 'template': 'component', 'className': 'Tag', 'libraryUri': 'package:engine_fixtures/widgets/badge.dart', 'index': 0});
      expect(r.newContent, contains('const Tag(),'));
      final out = r.newContent!;
      return out.substring(0, out.indexOf('\nWidget build'));
    }

    const material = "import 'package:flutter/material.dart';\n";
    test('relative, in alphabetical order', () async {
      expect(await insert("import 'dart:async';\n\n$material\nimport 'b.dart';\nimport 'z.dart';\n"),
          "import 'dart:async';\n\n$material\nimport 'b.dart';\nimport 'widgets/badge.dart';\nimport 'z.dart';\n");
    });
    test('package style when that is what the file uses, among the package imports', () async {
      expect(await insert("import 'dart:async';\n\nimport 'package:engine_fixtures/b.dart';\n$material"),
          "import 'dart:async';\n\nimport 'package:engine_fixtures/b.dart';\nimport 'package:engine_fixtures/widgets/badge.dart';\n$material");
    });
    test('at the end when the others are not in order; none of them moves', () async {
      expect(await insert("$material\nimport 'z.dart';\nimport 'b.dart'; // Used below.\n"),
          "$material\nimport 'z.dart';\nimport 'b.dart'; // Used below.\nimport 'widgets/badge.dart';\n");
    });
    test('in double quotes when the file uses them', () async {
      final before = 'import "package:flutter/material.dart";\nimport "b.dart";\n';
      expect(await insert(before), '${before}import "widgets/badge.dart";\n');
    });
  });

  group("the project's formatter settings", () {
    const long = "Column(\n    children: [\n      Text('one two three four', style: TextStyle(fontSize: 13, color: Colors.red)),\n    ],\n  )";
    Future<String> wrapped({String options = '', String language = '^3.12.0'}) async {
      final own = scratchPackage('clean_code_settings');
      addTearDown(() => removeScratchPackage(own));
      final alone = TransformEngine(validateSemantics: false);
      File(p.join(own.path, 'analysis_options.yaml')).writeAsStringSync(options);
      final config = File(p.join(own.path, '.dart_tool', 'package_config.json'));
      config.writeAsStringSync(config.readAsStringSync().replaceAllMapped(
          RegExp(r'("name": "engine_fixtures",[^}]*"languageVersion": ")[\d.]+'), (m) => '${m[1]}$language'));
      final file = File(p.join(own.path, 'lib', 'a.dart'))..writeAsStringSync(page(long));
      final r = await alone.compute(TransformRequest(file: file.path, offset: page(long).indexOf('Text('), operation: VisualOperation.fromJson({'type': 'wrapWidget', 'wrapper': 'Center'})));
      await alone.dispose();
      expect(r.ok, isTrue, reason: r.error?.message);
      return r.newContent!;
    }

    test('page_width', () async {
      expect(await wrapped(options: 'formatter:\n  page_width: 120\n', language: '3.12'),
          contains("      Center(\n        child: Text('one two three four', style: TextStyle(fontSize: 13, color: Colors.red)),\n      ),\n"));
      expect(await wrapped(language: '3.12'),
          contains("      Center(\n        child: Text(\n          'one two three four',\n          style: TextStyle(fontSize: 13, color: Colors.red),\n        ),\n      ),\n"));
    });
    test('trailing_commas: preserve', () async {
      const kept = "Column(\n    children: [\n      Text(\n        'a',\n      ),\n    ],\n  )";
      final own = scratchPackage('clean_code_commas');
      addTearDown(() => removeScratchPackage(own));
      final alone = TransformEngine(validateSemantics: false);
      File(p.join(own.path, 'analysis_options.yaml')).writeAsStringSync('formatter:\n  trailing_commas: preserve\n');
      File(p.join(own.path, 'lib', 'a.dart')).writeAsStringSync(page(kept));
      final r = await alone.compute(TransformRequest(file: p.join(own.path, 'lib', 'a.dart'), offset: page(kept).indexOf('Text('), operation: VisualOperation.fromJson({'type': 'wrapWidget', 'wrapper': 'Center'})));
      await alone.dispose();
      expect(r.newContent, contains("      Center(\n        child: Text(\n          'a',\n        ),\n      ),\n"));
      expect((await edit(page(kept), 'Text(', {'type': 'wrapWidget', 'wrapper': 'Center'})).newContent, contains("      Center(child: Text('a')),\n"));
    });
    test('the short style of Dart before 3.7', () async {
      expect(await wrapped(language: '3.6'),
          contains("      Center(\n          child: Text('one two three four',\n              style: TextStyle(fontSize: 13, color: Colors.red))),\n"));
    });
  });

  test('a syntax error elsewhere: the edit is written as before formatting existed', () async {
    final before = "${page("Column(children: [Text('a')])")}\nvoid broken( {\n";
    final r = await engine.compute(TransformRequest(file: p.join(pkg.path, 'lib', 'a.dart'), offset: before.indexOf('Text('), content: before, operation: VisualOperation.fromJson({'type': 'wrapWidget', 'wrapper': 'Center'})));
    expect(r.ok, isTrue, reason: r.error?.message);
    expect(r.newContent, before.replaceFirst("Text('a')", "Center(child: Text('a'))"));
  });

  test('CRLF: a wrap, its undo, and an insert only write CRLF', () async {
    final before = page("Column(\n    children: [\n      // The title.\n      Text('a'),\n    ],\n  )", eol: '\r\n');
    for (final op in [
      {'type': 'wrapWidget', 'wrapper': 'Center'},
      {'type': 'wrapWidget', 'wrapper': 'Column'},
    ]) {
      expect((await edit(before, "Text('a')", op)).newContent, isNot(contains(RegExp(r'(?<!\r)\n'))));
    }
    expect((await edit(before, 'Column(', {'type': 'insertWidget', 'template': 'Radio', 'index': 0})).newContent, isNot(contains(RegExp(r'(?<!\r)\n'))));
  });

  test('a property edit of a long line changes the value and nothing else', () async {
    const line = "Text('one two three', style: TextStyle(fontSize: 13, color: Colors.red, fontWeight: FontWeight.w600))";
    final r = await edit(page("Column(children: [$line])"), 'Text(', {'type': 'setTextStyle', 'fontSize': 20});
    expect(r.newContent, page("Column(children: [${line.replaceFirst('13', '20')}])"));
    expect(r.edits, hasLength(1));
  });

  test('an edit in an unformatted file leaves every other line of it alone', () async {
    final messy = page("Column(\n    children: [\n        Text( 'x' ),\n      Text('a', style: TextStyle(fontSize: 13, color: Colors.red, fontWeight: FontWeight.w600)),\n          Text('y',),\n    ],\n  )");
    final r = await edit(messy, "Text('a'", {'type': 'wrapWidget', 'wrapper': 'Center'});
    expect(lineChanges(messy, r.newContent!), hasLength(1));
    expect(r.newContent, contains("        Text( 'x' ),\n      Center(\n        child: Text(\n          'a',\n"));
    expect(r.newContent, contains("      ),\n          Text('y',),\n    ],\n"));
  });
}
