import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Scratch files live in the fixture package so they resolve against Flutter.
final scratchDir = Directory(p.join('test', 'fixtures', '_inspect'));

String write(String name, String content) {
  scratchDir.createSync(recursive: true);
  final path = p.join(scratchDir.path, name);
  File(path).writeAsStringSync(content);
  return path;
}

Future<InspectResult> inspectAt(TransformEngine engine, String path, String find) async {
  final content = File(path).readAsStringSync();
  final offset = content.indexOf(find);
  expect(offset, isNonNegative, reason: 'marker $find not in $path');
  return engine.inspect(InspectRequest(
    file: path,
    offset: offset,
    content: content,
    expectedSha256: sha256Of(content),
  ));
}

SourceProperty prop(InspectResult result, String name) {
  expect(result.ok, isTrue, reason: result.error?.toString());
  return result.properties.firstWhere((p) => p.name == name);
}

void main() {
  final engine = TransformEngine();
  tearDownAll(() async {
    await engine.dispose();
    if (scratchDir.existsSync()) scratchDir.deleteSync(recursive: true);
  });

  test('a literal EdgeInsets is literal, and the file is not written', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box() => Padding(padding: const EdgeInsets.all(12), child: const SizedBox());
''';
    final path = write('literal.dart', source);
    final result = await inspectAt(engine, path, 'Padding(');
    expect(File(path).readAsStringSync(), source);
    final padding = prop(result, 'padding');
    expect(padding.state, 'literal');
    expect(padding.directional, isFalse);
    expect(padding.edges, const EdgeValues.all(12));
    expect(padding.editableBy, 'setPadding');
    expect(result.operations, contains('setPadding'));
    expect(result.sourceSha256, sha256Of(source));
    expect(result.target!.widgetType, 'Padding');
    expect(result.target!.constContext, isFalse);
  });

  test('EdgeInsetsDirectional keeps start and end', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box() => Padding(
  padding: const EdgeInsetsDirectional.only(start: 8, top: 2),
  child: const SizedBox(),
);
''';
    final path = write('directional.dart', source);
    final padding = prop(await inspectAt(engine, path, 'Padding('), 'padding');
    expect(padding.state, 'literal');
    expect(padding.directional, isTrue);
    expect(padding.edges, const EdgeValues(8, 2, 0, 0));
    expect(File(path).readAsStringSync(), source);
  });

  test('a variable is not a literal and not a theme', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box(EdgeInsets pagePadding) => Padding(padding: pagePadding, child: const SizedBox());
''';
    final path = write('variable.dart', source);
    final padding = prop(await inspectAt(engine, path, 'Padding('), 'padding');
    expect(padding.state, 'variable');
    expect(padding.editableBy, isNull);
    expect(padding.text, 'pagePadding');
  });

  test('a shared constant is a variable, not a literal', () async {
    const source = '''
import 'package:flutter/widgets.dart';

class AppSpacing {
  static const page = EdgeInsets.all(16);
}

Widget box() => Padding(padding: AppSpacing.page, child: const SizedBox());
''';
    final path = write('shared.dart', source);
    final padding = prop(await inspectAt(engine, path, 'Padding('), 'padding');
    expect(padding.state, 'variable');
    expect(padding.editableBy, isNull);
  });

  test('Theme.of is theme, and a ColorScheme name alone is not', () async {
    const source = '''
import 'package:flutter/material.dart';

Widget banner(BuildContext context, ColorScheme colorScheme) {
  return Column(children: [
    Container(color: Theme.of(context).colorScheme.primary, height: 10),
    Container(color: colorScheme.primary, height: 10),
  ]);
}
''';
    final path = write('theme.dart', source);
    final content = File(path).readAsStringSync();
    final theme = await engine.inspect(InspectRequest(
      file: path,
      offset: content.indexOf('Container(color: Theme'),
      content: content,
      expectedSha256: sha256Of(content),
    ));
    final scheme = await engine.inspect(InspectRequest(
      file: path,
      offset: content.indexOf('Container(color: colorScheme'),
      content: content,
      expectedSha256: sha256Of(content),
    ));
    expect(prop(theme, 'color').state, 'theme');
    expect(prop(theme, 'color').editableBy, isNull);
    expect(prop(scheme, 'color').state, isNot('theme'));
    expect(prop(scheme, 'color').state, 'variable');
  });

  test('an omitted alignment reports the known constructor default, and omitted padding does not invent one', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget column() => Column(children: const [SizedBox()]);
Widget pad() => Padding(child: const SizedBox());
''';
    final path = write('defaults.dart', source);
    final content = File(path).readAsStringSync();
    final column = await engine.inspect(InspectRequest(
      file: path,
      offset: content.indexOf('Column('),
      content: content,
      expectedSha256: sha256Of(content),
    ));
    final main = prop(column, 'mainAxisAlignment');
    expect(main.state, 'default');
    expect(main.enumValue, 'start');
    expect(main.present, isFalse);
    expect(main.editableBy, 'setAlignment');
    final cross = prop(column, 'crossAxisAlignment');
    expect(cross.state, 'default');
    expect(cross.enumValue, 'center');

    final padding = prop(
      await engine.inspect(InspectRequest(
        file: path,
        offset: content.indexOf('Padding('),
        content: content,
        expectedSha256: sha256Of(content),
      )),
      'padding',
    );
    expect(padding.state, 'absent');
    expect(padding.number, isNull);
    expect(padding.edges, isNull);
    expect(padding.editableBy, 'setPadding');
  });

  test('a named constructor blocks the operation that cannot edit it', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box() => const SizedBox.expand();
''';
    final path = write('expand.dart', source);
    final result = await inspectAt(engine, path, 'SizedBox.expand');
    expect(result.status, 'resolved');
    expect(result.operations, isNot(contains('setDimension')));
    expect(result.unavailable.map((u) => u.operation), contains('setDimension'));
    expect(result.target!.namedConstructor, 'expand');
  });

  test('a custom widget is located and explained, not edited', () async {
    const source = '''
import 'package:flutter/widgets.dart';

class Mine extends StatelessWidget {
  const Mine({super.key});
  @override
  Widget build(BuildContext context) => const SizedBox();
}

Widget use() => const Mine();
''';
    final path = write('custom.dart', source);
    final result = await inspectAt(engine, path, 'const Mine()');
    expect(result.ok, isTrue);
    expect(result.status, 'unsupported');
    expect(result.operations, isEmpty);
    expect(result.reason, contains('built from other widgets'));
    expect(result.properties, isEmpty);
    expect(File(path).readAsStringSync(), source);
  });

  test('a stale hash is refused and the file is untouched', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box() => const SizedBox();
''';
    final path = write('stale.dart', source);
    final result = await engine.inspect(InspectRequest(
      file: path,
      offset: source.indexOf('SizedBox'),
      content: source,
      expectedSha256: sha256Of('something else'),
    ));
    expect(result.ok, isFalse);
    expect(result.status, 'stale');
    expect(result.error!.code, ErrorCode.staleSource);
    expect(File(path).readAsStringSync(), source);
  });

  test('a position held in a variable is not an editable anchor', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget at(double x) => Stack(children: [Positioned(left: x, top: 0, child: const SizedBox())]);
''';
    final path = write('position.dart', source);
    final result = await inspectAt(engine, path, 'Positioned(');
    expect(prop(result, 'left').state, 'variable');
    expect(prop(result, 'left').editableBy, isNull);
    expect(prop(result, 'top').state, 'literal');
    expect(prop(result, 'top').number, 0);
    expect(prop(result, 'top').editableBy, 'setPosition');
    expect(prop(result, 'width').state, 'absent');
    // 5E.3: setPosition may insert width; the engine still enforces two-of-three.
    expect(prop(result, 'width').editableBy, 'setPosition');
  });

  test('5E.4 layout arguments are classified for their operations', () async {
    const source = '''
import 'package:flutter/material.dart';

const gap = 8.0;

Widget layout(Alignment a) => Column(spacing: gap, children: [
      Row(spacing: 4, children: [Flexible(fit: FlexFit.tight, child: Text('f')), Expanded(flex: 2, child: Text('e'))]),
      Align(alignment: Alignment.bottomRight, child: Text('a')),
      Align(alignment: AlignmentDirectional.topStart, child: Text('d')),
      Align(alignment: Alignment(0.2, 0), child: Text('x')),
      Align(alignment: a, child: Text('v')),
      Container(margin: const EdgeInsets.symmetric(horizontal: 8), child: Text('m')),
    ]);
''';
    final path = write('layout.dart', source);
    final column = await inspectAt(engine, path, 'Column(');
    expect(prop(column, 'spacing').state, 'variable');
    expect(prop(column, 'spacing').editableBy, isNull);
    final row = await inspectAt(engine, path, 'Row(');
    expect(prop(row, 'spacing').number, 4);
    expect(prop(row, 'spacing').editableBy, 'setSpacing');
    final flexible = await inspectAt(engine, path, 'Flexible(');
    expect(prop(flexible, 'fit').enumValue, 'tight');
    expect(prop(flexible, 'fit').editableBy, 'setFlex');
    expect(prop(flexible, 'flex').state, 'absent');
    final expanded = await inspectAt(engine, path, 'Expanded(');
    expect(prop(expanded, 'flex').number, 2);
    expect(prop(expanded, 'flex').editableBy, 'setFlex');
    final align = await inspectAt(engine, path, 'Align(alignment: Alignment.bottomRight');
    expect(prop(align, 'alignment').enumValue, 'bottomRight');
    expect(prop(align, 'alignment').editableBy, 'setAlignment2D');
    final directional = await inspectAt(engine, path, 'Align(alignment: AlignmentDirectional');
    expect(prop(directional, 'alignment').enumValue, 'topStart');
    expect(prop(directional, 'alignment').directional, isTrue);
    final arbitrary = await inspectAt(engine, path, 'Align(alignment: Alignment(0.2');
    expect(prop(arbitrary, 'alignment').editableBy, isNull);
    final variable = await inspectAt(engine, path, 'Align(alignment: a,');
    expect(prop(variable, 'alignment').state, 'variable');
    expect(prop(variable, 'alignment').editableBy, isNull);
    final container = await inspectAt(engine, path, 'Container(');
    expect(prop(container, 'margin').edges, const EdgeValues(8, 0, 8, 0));
    expect(prop(container, 'margin').editableBy, 'setMargin');
  });

  test('5F: the result says whether the file imports material', () async {
    final widgets = write('widgets_only.dart', '''
import 'package:flutter/widgets.dart';

Widget box() => Column(children: const [SizedBox()]);
''');
    final material = write('material.dart', '''
import 'package:flutter/material.dart';

Widget box() => Column(children: const [SizedBox()]);
''');
    final a = await inspectAt(engine, widgets, 'Column(');
    final b = await inspectAt(engine, material, 'Column(');
    expect(a.materialImport, isFalse);
    expect(a.toJson()['materialImport'], isFalse);
    expect(b.materialImport, isTrue);
  });

  test('the second inspection of the same file is warm', () async {
    const source = '''
import 'package:flutter/widgets.dart';

Widget box() => Padding(padding: const EdgeInsets.all(4), child: const SizedBox());
''';
    final path = write('warm.dart', source);
    await inspectAt(engine, path, 'Padding(');
    final again = await inspectAt(engine, path, 'Padding(');
    expect(again.ok, isTrue);
    expect(again.elapsedMs, lessThan(1500));
  });

  test('a written colour comes with its value, wherever it is written', () async {
    final path = write('colours.dart', r"""
import 'package:flutter/material.dart';

Widget a() => Column(children: [
  FilledButton(onPressed: null, style: FilledButton.styleFrom(backgroundColor: const Color(0xFFC67C4E), foregroundColor: Colors.white), child: Text('Add')),
  Container(decoration: BoxDecoration(color: Colors.red)),
  Card(color: Colors.red[100]),
  Icon(Icons.star, color: Colors.red.shade900),
  Text('style', style: TextStyle(color: Color(0x80112233))),
  Divider(),
]);
""");
    String? colour(InspectResult r, String name) => prop(r, name).toJson()['color'] as String?;
    final button = await inspectAt(engine, path, 'FilledButton(');
    expect([colour(button, 'backgroundColor'), colour(button, 'foregroundColor')], ['#FFC67C4E', '#FFFFFFFF']);
    expect(colour(await inspectAt(engine, path, 'Container('), 'color'), '#FFF44336');
    expect(colour(await inspectAt(engine, path, 'Card('), 'color'), '#FFFFCDD2');
    expect(colour(await inspectAt(engine, path, 'Icon('), 'color'), '#FFB71C1C');
    expect(colour(await inspectAt(engine, path, "Text('style'"), 'color'), '#80112233');
    expect(colour(await inspectAt(engine, path, 'Divider('), 'color'), isNull);
  });

  test('S3: package colour tokens are named with their value; theme colours by name', () async {
    write('tokens_theme.dart', r"""
import 'package:flutter/material.dart';

class Brand {
  static const espresso = Color(0xFF3E2723);
  static const caramel = Color(0xFFC67C4E);
  static const Color accent = Colors.teal;
  static const _hidden = Color(0xFF000000);
  final notStatic = const Color(0xFF111111);
}

const brandRed = Color(0xFFD32F2F);
""");
    final path = write('tokens_use.dart', r"""
import 'package:flutter/material.dart';
import 'tokens_theme.dart';

Widget a(BuildContext context) => Column(children: [
  FilledButton(onPressed: null, style: FilledButton.styleFrom(backgroundColor: Brand.caramel), child: Text('Add')),
  Container(color: brandRed),
  Text('x', style: TextStyle(color: Theme.of(context).colorScheme.primary)),
  Icon(Icons.star, color: Colors.amber),
]);
""");
    final button = prop(await inspectAt(engine, path, 'FilledButton('), 'backgroundColor');
    expect(button.state, 'token');
    expect(button.editableBy, 'setColor');
    expect(button.token?['name'], 'Brand.caramel');
    expect(button.token?['value'], '#FFC67C4E');
    expect(button.token?['line'], 5);
    expect(p.basename(button.token?['file'] as String), 'tokens_theme.dart');

    final box = prop(await inspectAt(engine, path, 'Container('), 'color');
    expect(box.state, 'token');
    expect(box.token?['name'], 'brandRed');

    final themed = prop(await inspectAt(engine, path, "Text('x'"), 'color');
    expect(themed.state, 'theme');
    expect(themed.token, {'name': 'colorScheme.primary', 'theme': true});
    expect(themed.editableBy, isNull);

    final palette = prop(await inspectAt(engine, path, 'Icon('), 'color');
    expect(palette.state, 'literal');
    expect(palette.token, isNull);

    final listed = listColorTokens(p.absolute('test', 'fixtures'), directory: p.absolute(scratchDir.path));
    final names = listed.map((t) => t.name).toList();
    expect(names, containsAll(['Brand.espresso', 'Brand.caramel', 'Brand.accent', 'brandRed']));
    expect(names.where((n) => n.contains('hidden') || n.contains('notStatic')), isEmpty);
    expect(listed.firstWhere((t) => t.name == 'Brand.accent').valueText, 'Colors.teal');
  });

  test('S2: visible, opacity, per-corner radius, border, shadow and clip are reported', () async {
    final path = write('appearance.dart', r"""
import 'package:flutter/material.dart';

Widget a() => Column(children: [
  Opacity(opacity: 0.5, child: Text('faded')),
  Visibility(visible: false, child: Text('hidden')),
  Text('plain'),
  Container(
    clipBehavior: Clip.antiAlias,
    decoration: BoxDecoration(
      borderRadius: BorderRadius.only(topLeft: Radius.circular(16)),
      border: Border.all(color: Color(0xFF3E2723), width: 2),
      boxShadow: [BoxShadow(color: Color(0x33000000), blurRadius: 8, offset: Offset(0, 2))],
    ),
  ),
]);
""");
    final faded = await inspectAt(engine, path, "Text('faded");
    expect(prop(faded, 'opacity').number, 0.5);
    expect(prop(faded, 'opacity').editableBy, 'setOpacity');
    expect(prop(faded, 'visible').enumValue, 'true');
    final hidden = await inspectAt(engine, path, 'Visibility(');
    expect(prop(hidden, 'visible').enumValue, 'false');
    final plain = await inspectAt(engine, path, "Text('plain");
    expect(prop(plain, 'opacity').state, 'default');
    expect(prop(plain, 'visible').state, 'default');

    final box = await inspectAt(engine, path, 'Container(');
    final radius = prop(box, 'radius');
    expect(radius.state, 'literal');
    expect(radius.number, isNull);
    expect(radius.values, {'topLeft': 16.0, 'topRight': 0.0, 'bottomRight': 0.0, 'bottomLeft': 0.0});
    expect(prop(box, 'border').values, {'width': 2, 'color': '#FF3E2723'});
    expect(prop(box, 'shadow').values, {'blur': 8, 'spread': 0, 'x': 0, 'y': 2, 'color': '#33000000'});
    expect(prop(box, 'clip').enumValue, 'antiAlias');
  });

  group('where bound text comes from (UX-035)', () {
    test('its declaration, in the same file or another, also behind a call or in one value mixed in', () async {
      const data = """
class Drink {
  const Drink(this.name, this.price);
  final String name;
  final double price;
  String get label => 'Hot \$name';
  String short(int n) => name;
}
""";
      const card = """
import 'package:flutter/widgets.dart';
import 'origin_data.dart';

const shop = 'Brew';

class Card extends StatelessWidget {
  const Card({super.key, required this.drink, this.title});
  final Drink drink;
  final String? title;

  @override
  Widget build(BuildContext context) {
    final note = title ?? 'x';
    return Column(children: [
      Text(drink.name), //0
      Text(drink.label), //1
      Text(drink.short(3)), //2
      Text(drink.price.toStringAsFixed(2)), //3
      Text('Now \${drink.price}'), //4
      Text(note), //5
      Text(this.title!), //6
      Text(shop), //7
    ]);
  }
}
""";
      final dataFile = write('origin_data.dart', data);
      final path = write('origin_card.dart', card);
      Future<(String, String, String)> at(int i) async {
        final line = card.split('\n').firstWhere((l) => l.endsWith('//$i')).trim();
        final origin = prop(await inspectAt(engine, path, line), 'text').toJson()['origin']! as Map;
        final file = origin['file']! as String;
        final text = File(file).readAsLinesSync()[(origin['line']! as int) - 1];
        final column = origin['column']! as int;
        return (p.basename(file), origin['name']! as String, text.substring(column - 1));
      }

      expect(await at(0), (p.basename(dataFile), 'name', 'name;'));
      expect(await at(1), (p.basename(dataFile), 'label', "label => 'Hot \$name';"));
      expect(await at(2), (p.basename(dataFile), 'short', 'short(int n) => name;'));
      expect(await at(3), (p.basename(dataFile), 'price', 'price;'));
      expect(await at(4), (p.basename(dataFile), 'price', 'price;'));
      expect(await at(5), ('origin_card.dart', 'note', "note = title ?? 'x';"));
      expect(await at(6), ('origin_card.dart', 'title', 'title;'));
      expect(await at(7), ('origin_card.dart', 'shop', "shop = 'Brew';"));
    });

    test('nothing when the place is not known: Flutter, two values, a choice, a file a tool writes', () async {
      write('strings.g.dart', "class S { static const hello = 'Hi'; static S of(int i) => S(); String get bye => 'Bye'; }\n");
      const source = """
import 'package:flutter/widgets.dart';
import 'strings.g.dart';

Widget a(BuildContext context, String x, String? y) => Column(children: [
  Text(S.hello), //0
  Text(S.of(1).bye), //1
  Text('\$x \$y'), //2
  Text(y ?? x), //3
  Text(Directionality.of(context).name), //4
  Text('plain'), //5
]);
""";
      final path = write('no_origin.dart', source);
      for (var i = 0; i < 6; i++) {
        final line = source.split('\n').firstWhere((l) => l.endsWith('//$i')).trim();
        final text = prop(await inspectAt(engine, path, line), 'text');
        expect(text.origin, isNull, reason: line);
        expect(text.reason, isNotEmpty);
      }
    });
  });

  test('6B/6C: text and icon content are reported, and the Icons list comes from the SDK', () async {
    final path = write('content.dart', r"""
import 'package:flutter/material.dart';

Widget a(String name, IconData glyph) => Column(children: [
  Text('Hello'),
  Text('Hi $name'),
  Icon(Icons.home, size: 20),
  Icon(glyph),
]);
""");
    final literal = prop(await inspectAt(engine, path, "Text('Hello"), 'text');
    expect(literal.state, 'literal');
    expect(literal.text, 'Hello');
    expect(literal.editableBy, 'setText');
    final mixed = prop(await inspectAt(engine, path, "Text('Hi"), 'text');
    expect(mixed.editableBy, isNull);
    expect(mixed.reason, contains('mixes in values'));

    final icon = await inspectAt(engine, path, 'Icon(Icons');
    expect(prop(icon, 'icon').enumValue, 'home');
    expect(prop(icon, 'icon').editableBy, 'setIcon');
    expect(prop(icon, 'size').number, 20);
    expect(prop(icon, 'size').editableBy, 'setDimension');
    final variable = prop(await inspectAt(engine, path, 'Icon(glyph'), 'icon');
    expect(variable.state, 'variable');
    expect(variable.editableBy, isNull);

    final content = File(path).readAsStringSync();
    final names = await engine.iconNames(InspectRequest(file: path, offset: content.indexOf('Icon(Icons'), content: content));
    expect(names['ok'], isTrue, reason: '$names');
    final list = names['names']! as List;
    expect(list, containsAll(['home', 'coffee', 'local_cafe', 'add']));
    expect(list.length, greaterThan(1000));
    final none = await engine.iconNames(InspectRequest(file: path, offset: content.indexOf('Icon(glyph'), content: content));
    expect(none['ok'], isFalse);
  });

  test('a button tells the words of its label, or why they stay (UX-020)', () async {
    final path = write('labels.dart', r"""
import 'package:flutter/material.dart';

List<Widget> all(String title, Widget label) => [
  ElevatedButton(onPressed: () {}, child: const Text('Order')),
  OutlinedButton.icon(onPressed: () {}, icon: const Icon(Icons.add), label: const Text('Add')),
  FilledButton.tonal(onPressed: () {}, child: Text(title)),
  TextButton(onPressed: () {}, child: label),
  FilledButton.icon(onPressed: () {}, label: const Row(children: [Text('x')])),
  const TextButton(onPressed: null, child: Text.rich(TextSpan(text: 'x'))),
];
""");
    for (final (find, text) in [('ElevatedButton(', 'Order'), ('OutlinedButton.icon(', 'Add')]) {
      final p = prop(await inspectAt(engine, path, find), 'text');
      expect((p.state, p.text, p.editableBy), ('literal', text, 'setText'));
    }
    final bound = await inspectAt(engine, path, 'FilledButton.tonal(');
    expect(bound.unavailable.map((u) => u.operation), isNot(contains('setText')), reason: 'the reason is at the label');
    expect((prop(bound, 'text').state, prop(bound, 'text').text, prop(bound, 'text').editableBy), ('variable', 'title', null));
    for (final (find, why) in [
      ('TextButton(onPressed: () {}', 'The label comes from `label`'),
      ('FilledButton.icon(', 'is a Row, not a plain text'),
      ('TextButton(onPressed: null', 'made in a special way'),
    ]) {
      final p = prop(await inspectAt(engine, path, find), 'text');
      expect(p.editableBy, isNull);
      expect(p.reason, contains(why));
    }
  });

  test('a Row or Column tells its spacers and the distance they make (UX-021)', () async {
    final path = write('spacers.dart', r"""
import 'package:flutter/material.dart';

const g = 4.0;
List<Widget> all(bool more) => [
  Column(children: const [Text('even'), SizedBox(height: 8), Text('b'), SizedBox(height: 8.0), Text('c')]),
  Row(children: const [SizedBox(width: 2), Text('uneven'), SizedBox(width: 8), Text('b'), SizedBox(width: 16), Text('c'), SizedBox(width: 8), Text('d')]),
  Row(spacing: 2, children: const [Text('both'), SizedBox(width: 8), SizedBox(width: 1), Text('b')]),
  Column(children: [const Text('block'), if (more) ...[const SizedBox(height: 8), const Text('b')]]),
  Column(children: const [Text('named'), SizedBox(height: g), Text('b'), SizedBox.square(dimension: 8)]),
  Column(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: const [Text('shared'), SizedBox(height: 8), Text('b')]),
  Column(children: const [Text('none'), SizedBox(width: 8), SizedBox(height: 8, child: Text('x')), Spacer(), Divider()]),
  Column(children: const [Text('end'), SizedBox(height: 8)]),
];
""");
    final source = File(path).readAsStringSync();
    Future<Map<String, Object?>?> spacers(String text) async {
      final at = source.indexOf("Text('$text')");
      final line = source.substring(source.lastIndexOf('\n', at) + 1);
      return (await inspectAt(engine, path, line.substring(0, 60).trim())).spacers;
    }

    expect(await spacers('even'), {'count': 2, 'distances': [8, 8], 'value': 8, 'changes': isEmpty});
    expect(await spacers('uneven'), {
      'count': 4,
      'distances': [8, 16, 8],
      'value': 8,
      'changes': ['The distances are 8, 16 and 8 now. All of them become 8.', 'The space of 2 at the start goes away. Set it as padding if you want to keep it.'],
    });
    expect(await spacers('both'), containsPair('distances', [15]), reason: 'the gap is there on both sides of each spacer');
    expect(await spacers('block'), allOf(containsPair('count', 1), containsPair('refusal', contains('inside an `if`'))));
    expect(await spacers('named'), allOf(containsPair('count', 2), containsPair('refusal', contains('SizedBox(height: g)'))));
    expect((await spacers('shared'))!['changes'], [contains('free space is shared out')]);
    expect(await spacers('none'), isNull);
    expect(await spacers('end'), containsPair('distances', isEmpty));
  });
}
