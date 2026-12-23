import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/scratch_package.dart';

/// `engine.components` lists the fixture package's own widgets. The scratch
/// `lib/` is created for the test and removed afterwards.
void main() {
  final pkg = scratchPackage('components');
  final root = pkg.path;
  final lib = Directory(p.join(root, 'lib'));
  final engine = TransformEngine();

  setUpAll(() {
    final dir = Directory(p.join(lib.path, '_components'))..createSync(recursive: true);
    File(p.join(dir.path, 'cards.dart')).writeAsStringSync('''
import 'package:flutter/material.dart';

class Item {
  const Item(this.name);
  final String name;
}

class TagChip extends StatelessWidget {
  const TagChip({super.key, required this.label, this.selected = false});
  final String label;
  final bool selected;
  @override
  Widget build(BuildContext context) => Text(label);
}

class ItemCard extends StatefulWidget {
  const ItemCard({super.key, required this.item});
  final Item item;
  @override
  State<ItemCard> createState() => _ItemCardState();
}

class _ItemCardState extends State<ItemCard> {
  @override
  Widget build(BuildContext context) => Text(widget.item.name);
}

class _Private extends StatelessWidget {
  const _Private();
  @override
  Widget build(BuildContext context) => const SizedBox();
}

abstract class BaseTile extends StatelessWidget {
  const BaseTile({super.key});
}
''');
    File(p.join(dir.path, 'cards.g.dart')).writeAsStringSync('''
// GENERATED CODE - DO NOT MODIFY BY HAND
import 'package:flutter/widgets.dart';

class GeneratedBox extends StatelessWidget {
  const GeneratedBox({super.key});
  @override
  Widget build(BuildContext context) => const SizedBox();
}
''');
  });

  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  test('lists public concrete widgets with their insert call or the reason', () async {
    final result = await engine.components(packageRoot: root, workspaceRoot: root);
    expect(result['ok'], isTrue, reason: '$result');
    final components = (result['components'] as List).cast<Map<String, Object?>>();
    expect(components.map((c) => c['className']), ['ItemCard', 'TagChip']);

    final chip = components[1];
    expect(chip['snippet'], "const TagChip(label: 'Label')");
    expect(chip['reason'], isNull);
    expect(chip['superclass'], 'StatelessWidget');
    expect(chip['line'], 8);
    expect(chip['libraryUri'], 'package:engine_fixtures/_components/cards.dart');

    final card = components[0];
    expect(card['snippet'], isNull);
    expect(card['reason'], contains('ItemCard needs data from your app: `item` (Item)'));
    expect(card['superclass'], 'StatefulWidget');
  });

  test('the workspace root may differ from the package root only in drive-letter case', () async {
    final flipped = root[0] == root[0].toUpperCase() ? root[0].toLowerCase() + root.substring(1) : root[0].toUpperCase() + root.substring(1);
    final result = await engine.components(packageRoot: root, workspaceRoot: flipped);
    expect(result['ok'], isTrue, reason: '$result');
  }, testOn: 'windows');

  test('refuses a package outside the workspace', () async {
    final result = await engine.components(packageRoot: root, workspaceRoot: p.join(root, 'cases'));
    expect(result['ok'], isFalse);
    expect((result['error'] as Map)['code'], 'outsideWorkspace');
  });
}
