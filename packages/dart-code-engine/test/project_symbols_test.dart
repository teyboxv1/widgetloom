import 'dart:convert';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/scratch_package.dart';

/// Golden test for the sidebar index (Studio S4): the sources in
/// `fixtures/symbols/lib` are copied into a scratch copy of the fixture package (so
/// they resolve against Flutter), indexed, and compared with
/// `fixtures/symbols/expected.json`. Run with `UPDATE_GOLDENS=1` to rewrite it.
// A package of its own: the sources resolve against Flutter without touching
// test/fixtures/lib, which the golden cases use in parallel.
final pkg = scratchPackage('symbols');
final fixtures = pkg.path;
final lib = Directory(p.join(fixtures, 'lib'));
final golden = File(p.join('test', 'fixtures', 'symbols', 'expected.json'));

/// The index without machine-specific fields.
Object? portable(Object? json) => switch (json) {
      Map() => {
          for (final e in json.entries)
            if (!const {'file', 'packageRoot', 'elapsedMs'}.contains(e.key)) e.key: portable(e.value),
        },
      List() => [for (final v in json) portable(v)],
      _ => json,
    };

void main() {
  final engine = TransformEngine();

  setUpAll(() {
    final source = Directory(p.join('test', 'fixtures', 'symbols', 'lib'));
    for (final f in source.listSync(recursive: true).whereType<File>()) {
      final to = File(p.join(lib.path, p.relative(f.path, from: source.path)));
      to.parent.createSync(recursive: true);
      f.copySync(to.path);
    }
  });

  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  test('components, screens and colour tokens match the golden', () async {
    final result = await engine.projectSymbols(fixtures);
    expect(result['ok'], isTrue, reason: '$result');
    final actual = const JsonEncoder.withIndent('  ').convert(portable(result));
    if (Platform.environment['UPDATE_GOLDENS'] == '1') golden.writeAsStringSync('$actual\n');
    expect(actual, golden.readAsStringSync().trim().replaceAll('\r\n', '\n'));
  });

  test('the index sees new files and edits without a new engine', () async {
    final extra = File(p.join(lib.path, 'extra.dart'));
    extra.writeAsStringSync('''
import 'package:flutter/widgets.dart';
import 'widgets/item_card.dart';

class Extra extends StatelessWidget {
  const Extra({super.key});
  @override
  Widget build(BuildContext context) => ItemCard(title: 'x', onTap: () {});
}
''');
    try {
      final result = await engine.projectSymbols(fixtures);
      final components = (result['components'] as List).cast<Map>();
      expect(components.map((c) => c['name']), contains('Extra'));
      expect(components.firstWhere((c) => c['name'] == 'ItemCard')['uses'], 5);
      expect(components.firstWhere((c) => c['name'] == 'Extra')['relPath'], 'lib/extra.dart');
    } finally {
      extra.deleteSync();
    }
    final again = await engine.projectSymbols(fixtures);
    expect((again['components'] as List).cast<Map>().map((c) => c['name']), isNot(contains('Extra')));
  });

  test('a route says what it needs and which tap opens it', () async {
    final extra = File(p.join(lib.path, 'routes.dart'));
    extra.writeAsStringSync('''
import 'package:flutter/material.dart';
import 'widgets/item_card.dart';

class ListPage extends StatefulWidget {
  const ListPage({super.key});
  @override
  State<ListPage> createState() => _ListPageState();
}

class _ListPageState extends State<ListPage> {
  void _open(String id) => Navigator.push(context, MaterialPageRoute(builder: (_) => ItemPage(itemId: id, onDone: () {})));
  @override
  Widget build(BuildContext context) => Scaffold(
        body: ItemCard(
          title: 'x',
          onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => ItemPage(itemId: 'x', onDone: () {}))),
        ),
      );
}

class ItemPage extends StatelessWidget {
  const ItemPage({super.key, required this.itemId, required this.onDone, this.note});
  final String itemId;
  final VoidCallback onDone;
  final String? note;
  @override
  Widget build(BuildContext context) => Scaffold(body: Text(itemId));
}
''');
    addTearDown(extra.deleteSync);
    final result = await engine.projectSymbols(fixtures);
    final page = (result['screens'] as List).cast<Map>().firstWhere((s) => s['name'] == 'ItemPage');
    expect(page['needs'], ['itemId']);
    expect(page['opensFrom'], contains(equals({'widget': 'ListPage', 'tap': 'ItemCard'})));
  });

  test('writes nothing', () async {
    final before = {
      for (final f in lib.listSync(recursive: true).whereType<File>()) f.path: f.readAsStringSync(),
    };
    await engine.projectSymbols(fixtures);
    for (final MapEntry(:key, :value) in before.entries) {
      expect(File(key).readAsStringSync(), value);
    }
  });

  test('refuses a folder without a pubspec, and one outside the workspace', () async {
    final none = await engine.projectSymbols(p.join(fixtures, 'symbols'));
    expect(none['ok'], isFalse);
    expect((none['error'] as Map)['code'], ErrorCode.fileNotFound);
    final outside = await engine.projectSymbols(fixtures, workspaceRoot: p.join(fixtures, 'symbols'));
    expect((outside['error'] as Map)['code'], ErrorCode.outsideWorkspace);
  });

  test('the workspace itself is allowed, whatever the drive letter case (VS Code says c:, Dart says C:)', () async {
    final root = p.absolute(fixtures);
    final flipped = root.length > 1 && root[1] == ':'
        ? (root[0] == root[0].toUpperCase() ? root[0].toLowerCase() : root[0].toUpperCase()) + root.substring(1)
        : root;
    final result = await engine.projectSymbols(root, workspaceRoot: flipped);
    expect(result['ok'], isTrue, reason: '$result');
  });
}
