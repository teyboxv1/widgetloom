import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/scratch_package.dart';

/// Audit round 5: what a component starts with when it is inserted, its
/// values on a screen, what counts as a use, copies of the project's
/// colours, and objects of the project as sample data.
void main() {
  final pkg = scratchPackage('round5');
  final engine = TransformEngine();
  String at(String name) => p.join(pkg.path, 'lib', name);
  String read(String name) => File(at(name)).readAsStringSync();
  void write(String name, String text) => (File(at(name))..parent.createSync(recursive: true)).writeAsStringSync(text);

  setUp(() {
    write('models.dart', '''
enum Mood { calm, busy }

class Drink {
  const Drink(this.id, {required this.name});
  final String id;
  final String name;
}

class Cup extends Drink {
  const Cup(super.id, {required super.name});
}
''');
    write('data/menu.dart', '''
import '../models.dart';

const drinks = [Drink('a', name: 'Espresso'), Drink('b', name: "Barista's")];
const special = Cup('c', name: 'Special');
final later = Drink('d', name: 'Later');
Drink changing = Drink('e', name: 'Changing');
const _hidden = Drink('f', name: 'Hidden');
const prices = [1, 2];

class Menu {
  static const featured = Drink('g', name: 'Featured');
  static const Drink? none = null;
  static Drink hidden() => _hidden;
}
''');
    write('theme.dart', '''
import 'package:flutter/material.dart';

abstract class Brand {
  static const caramel = Color(0xFFC67C4E);
  static const copper = Color(0xFFC67C4E);
  static const veil = Color(0x80C67C4E);
  static const teal = Colors.teal;
}
''');
    write('widgets.dart', '''
import 'package:flutter/material.dart';

import 'models.dart';

class Header extends StatelessWidget {
  const Header({super.key, required this.title, this.big = false});
  final String title;
  final bool big;
  @override
  Widget build(BuildContext context) => Text(title);
}

class Rich extends StatelessWidget {
  const Rich(
    this.drinkName, {
    super.key,
    required this.mood,
    required this.tint,
    required this.icon,
    required this.child,
    required this.tags,
    required this.avatarSize,
    required this.selectedIndex,
    required this.drinks,
  });
  final String drinkName;
  final Mood mood;
  final Color tint;
  final IconData icon;
  final Widget child;
  final List<String> tags;
  final double avatarSize;
  final int selectedIndex;
  final List<Drink> drinks;
  @override
  Widget build(BuildContext context) => Text(drinkName);
}

class SaveBar extends StatelessWidget {
  const SaveBar({super.key, required this.builder, required this.onSave, required this.leading});
  final WidgetBuilder builder;
  final Future<void> Function() onSave;
  final Widget leading;
  @override
  Widget build(BuildContext context) => leading;
}

class DrinkCard extends StatelessWidget {
  const DrinkCard({super.key, required this.drink, this.others = const []});
  final Drink drink;
  final List<Drink> others;
  @override
  Widget build(BuildContext context) => Text(drink.name);
}
''');
    write('screen.dart', '''
import 'package:flutter/material.dart';

Widget screen() {
  return Column(
    children: [
      const Text('Hi'),
    ],
  );
}
''');
  });
  tearDown(() {
    for (final f in Directory(p.join(pkg.path, 'lib')).listSync()) {
      f.deleteSync(recursive: true);
    }
  });
  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  Future<TransformResult> compute(String name, String find, Map<String, Object?> op) => engine.compute(
      TransformRequest(file: at(name), offset: read(name).indexOf(find), operation: VisualOperation.fromJson(op)));

  Future<TransformResult> insert(String cls, {String into = 'screen.dart'}) => compute(into, 'Column(', {
        'type': 'insertWidget',
        'template': 'component',
        'className': cls,
        'libraryUri': 'package:engine_fixtures/widgets.dart',
        'index': 1,
      });

  String selected(TransformResult r) {
    final s = r.selectAfter!;
    return r.newContent!.split('\n')[s.line - 1].substring(s.column - 1);
  }

  void undone(TransformResult r) {
    expect(applyEdits(r.newContent!, reverseEdits(r.originalContent!, r.edits)), r.originalContent);
    for (final f in r.otherFiles) {
      expect(applyEdits(f.newContent, reverseEdits(f.original, f.edits)), f.original);
    }
  }

  group('insert', () {
    test('a text gets its name, and the running app finds the widget behind const', () async {
      final r = await insert('Header');
      expect(r.ok, isTrue, reason: '${r.error}');
      expect(r.newContent, contains("import 'widgets.dart';"));
      expect(r.newContent, contains("      const Header(title: 'Title'),\n"));
      expect(selected(r), startsWith('Header('));
      undone(r);
    });

    test('every kind of value starts with something that compiles, and what it names is imported', () async {
      final r = await insert('Rich');
      expect(r.ok, isTrue, reason: '${r.error}');
      expect(r.newContent, contains("import 'models.dart';\nimport 'widgets.dart';\n"));
      expect(r.newContent, contains('''
      const Rich(
        'Drink name',
        mood: Mood.calm,
        tint: Color(0xFF9E9E9E),
        icon: Icons.star,
        child: Text('Child'),
        tags: ['Tag'],
        avatarSize: 48,
        selectedIndex: 0,
        drinks: [],
      ),
'''));
      expect(selected(r), startsWith('Rich('));
      undone(r);
    });

    test('a call with callbacks is not const, what is in it is', () async {
      final r = await insert('SaveBar');
      expect(r.ok, isTrue, reason: '${r.error}');
      expect(r.newContent, contains("builder: (context) => const Text('Builder')"));
      expect(r.newContent, contains('onSave: () async {}'));
      expect(r.newContent, contains("leading: const Text('Leading')"));
      expect(selected(r), startsWith('SaveBar('));
    });

    test('what only the app has is refused, naming it', () async {
      final r = await insert('DrinkCard');
      expect(r.ok, isFalse);
      expect(r.error!.message, 'DrinkCard needs data from your app: `drink` (Drink). It can\'t be added without it, so add it in the code.');
      expect(r.edits, isEmpty);
    });

    test('Flutter widgets with const are selected too, and named constructors at their name', () async {
      final card = await compute('screen.dart', 'Column(', {'type': 'insertWidget', 'template': 'Card', 'index': 0});
      expect(card.newContent, contains('const Card('));
      expect(selected(card), startsWith('Card('));

      write('named.dart', '''
import 'package:flutter/material.dart' as m;

m.Widget named(double w) {
  return m.Column(
    children: [
      m.SizedBox.square(dimension: w),
      const m.SizedBox.shrink(),
      m.Text('Last'),
    ],
  );
}
''');
      Future<TransformResult> down(int child) => compute('named.dart', 'm.Column(', {
            'type': 'reorderChild',
            'childOffset': read('named.dart').indexOf(child == 0 ? 'square(' : 'm.SizedBox.shrink'),
            'targetIndex': 2,
          });
      final square = await down(0), shrink = await down(1);
      expect(square.ok && shrink.ok, isTrue, reason: '${square.error} ${shrink.error}');
      expect(selected(square), startsWith('square('));
      expect(selected(shrink), startsWith('m.SizedBox.shrink('));
    });
  });

  group('values of a component on a screen', () {
    const screen = '''
import 'package:flutter/material.dart';

import 'widgets.dart';

Widget screen(String who) {
  return Column(children: [const Header(title: 'Title'), Header(title: who), Text(who)]);
}
''';
    setUp(() => write('screen.dart', screen));

    test('are described and can be typed over', () async {
      final info = (await engine.inspect(InspectRequest(file: at('screen.dart'), offset: screen.indexOf('Header(title: \'')))).toJson();
      final arguments = (info['arguments'] as List).cast<Map>();
      expect(arguments.map((a) => a['name']), ['title', 'big']);
      expect(arguments[0], allOf(containsPair('kind', 'string'), containsPair('editable', true)));
      expect((arguments[0]['argument'] as Map)['value'], 'Title');

      final r = await compute('screen.dart', "Header(title: '", {
        'type': 'setComponentValue', 'name': 'title', 'value': {'kind': 'string', 'value': r"It's $5"}, //
      });
      expect(r.newContent, contains(r"const Header(title: 'It\'s \$5')"));
      expect(r.edits, hasLength(1));
      undone(r);
      final big = await compute('screen.dart', "Header(title: '", {
        'type': 'setComponentValue', 'name': 'big', 'value': {'kind': 'bool', 'value': true}, //
      });
      expect(big.newContent, contains("const Header(title: 'Title', big: true)"));
    });

    test('that the code works out stay, and Flutter widgets have none', () async {
      final op = {'type': 'setComponentValue', 'name': 'title', 'value': {'kind': 'string', 'value': 'x'}};
      final worked = await compute('screen.dart', 'Header(title: who', op);
      expect(worked.error!.code, ErrorCode.nonLiteralValue);
      final text = await compute('screen.dart', 'Text(who', op);
      expect(text.error!.code, ErrorCode.unsupportedWidget);
      final info = (await engine.inspect(InspectRequest(file: at('screen.dart'), offset: screen.indexOf('Text(who')))).toJson();
      expect(info.containsKey('arguments'), isFalse);
    });

    test('without a name are changed where they are', () async {
      final inserted = (await insert('Rich')).newContent!;
      write('screen.dart', inserted);
      final r = await compute('screen.dart', 'Rich(', {
        'type': 'setComponentValue', 'name': 'drinkName', 'value': {'kind': 'string', 'value': 'Mocha'}, //
      });
      expect(r.newContent, inserted.replaceFirst("'Drink name'", "'Mocha'"));
    });
  });

  test('a use is a call or a passed on constructor in the app; previews are none', () async {
    write('app.dart', '''
import 'package:flutter/material.dart';
import 'package:flutter/widget_previews.dart';

import 'theme.dart';
import 'widgets.dart';

Widget one() => Header(title: 'x');
List<Widget> many(List<String> all) => [for (final a in all) Header(title: a)];
final make = Header.new;

@Preview()
Widget shown() => Container(color: Brand.caramel, child: Header(title: 'x'));
''');
    write('header.previews.dart', '''
import 'package:flutter/widgets.dart';
import 'widgets.dart';
Widget helper() => const Header(title: 'x');
''');
    final symbols = await engine.projectSymbols(pkg.path);
    final header = (symbols['components'] as List).cast<Map>().firstWhere((c) => c['name'] == 'Header');
    expect(header['uses'], 3);
    expect((symbols['colors'] as List).cast<Map>().firstWhere((c) => c['name'] == 'Brand.caramel')['uses'], 0);
  });

  group('copies of a colour', () {
    setUp(() {
      write('a.dart', '''
import 'package:flutter/material.dart';

Widget a(double o) => Column(children: const [
      Icon(Icons.add, color: Color(0xFFC67C4E)),
      Icon(Icons.add, color: Color(0x80C67C4E)),
      Icon(Icons.add, color: Color.fromARGB(255, 198, 124, 78)),
      Icon(Icons.add, color: Color(0xFFC67C4F)),
    ]);
''');
      write('b.dart', '''
import 'package:flutter/material.dart';

import 'theme.dart';

final used = Brand.caramel;
final b = Container(color: const Color.fromRGBO(198, 124, 78, 1));
final tealish = [Container(color: Colors.teal), Colors.teal.shade500, Colors.teal[500], Colors.teal.shade100];
final MaterialColor swatch = Colors.teal;
final theme = ThemeData(primarySwatch: Colors.teal);
''');
      write('b.previews.dart', "import 'package:flutter/widgets.dart';\nconst c = Color(0xFFC67C4E);\n");
    });

    Future<Map<String, Map>> colors() async => {
          for (final c in ((await engine.projectSymbols(pkg.path))['colors'] as List).cast<Map>()) c['name'] as String: c,
        };

    test('are found however they are written, by the exact value', () async {
      final all = await colors();
      List<String> texts(String name) => [for (final c in (all[name]!['copies'] as List? ?? const []).cast<Map>()) c['text'] as String];
      final caramel = ['Color(0xFFC67C4E)', 'Color.fromARGB(255, 198, 124, 78)', 'const Color.fromRGBO(198, 124, 78, 1)'];
      expect(texts('Brand.caramel'), caramel);
      expect(texts('Brand.copper'), caramel, reason: 'two colours with one value');
      expect(texts('Brand.veil'), ['Color(0x80C67C4E)']);
      expect(texts('Brand.teal'), ['Colors.teal', 'Colors.teal.shade500', 'Colors.teal[500]'], reason: 'a swatch is needed for primarySwatch');
      expect((all['Brand.caramel']!['copies'] as List).first, {'relPath': 'lib/a.dart', 'line': 4, 'column': 30, 'text': 'Color(0xFFC67C4E)'});
      expect(all['Brand.caramel']!['copyCount'], 3);
    });

    test('are linked in every file at once', () async {
      final r = await compute('a.dart', 'Color(0xFFC67C4E)', {'type': 'linkColor', 'token': 'Brand.caramel'});
      expect(r.ok, isTrue, reason: '${r.error}');
      expect(r.callSites, 3);
      expect(r.newContent, '''
import 'package:flutter/material.dart';

import 'theme.dart';

Widget a(double o) => Column(children: const [
      Icon(Icons.add, color: Brand.caramel),
      Icon(Icons.add, color: Color(0x80C67C4E)),
      Icon(Icons.add, color: Brand.caramel),
      Icon(Icons.add, color: Color(0xFFC67C4F)),
    ]);
''');
      expect(r.otherFiles.map((f) => p.basename(f.path)), ['b.dart']);
      expect(r.otherFiles.single.newContent, read('b.dart').replaceFirst('const Color.fromRGBO(198, 124, 78, 1)', 'Brand.caramel'));
      expect(r.selectAfter, isNull);
      undone(r);
    });

    test('the panel reads every notation', () async {
      final text = read('a.dart');
      final info = (await engine.inspect(InspectRequest(file: at('a.dart'), offset: text.lastIndexOf('Icon(', text.indexOf('fromARGB'))))).toJson();
      final color = (info['properties'] as List).cast<Map>().firstWhere((p) => p['name'] == 'color');
      expect(color, allOf(containsPair('color', '#FFC67C4E'), containsPair('editableBy', 'setColor')));
    });

    test('gone meanwhile: nothing is written', () async {
      write('a.dart', "import 'package:flutter/material.dart';\nfinal x = Text('x');\n");
      final r = await compute('a.dart', 'Text(', {'type': 'linkColor', 'token': 'Brand.caramel'});
      expect(r.error!.message, contains('changed in the code meanwhile'));
    });
  });

  group('sample objects', () {
    const previews = '''
import 'package:flutter/widget_previews.dart';
import 'package:flutter/widgets.dart';

import 'models.dart';
import 'widgets.dart';

@Preview(name: 'Card')
Widget card() => const DrinkCard(drink: Drink('x', name: 'Inline'));
''';
    setUp(() => write('card.previews.dart', previews));

    test("a name Flutter's preview tool can't copy is refused", () async {
      for (final type in ['addPreviewVariant', 'setPreviewOptions']) {
        for (final name in [r'Only $5', r'a\b', "It's"]) {
          final r = await compute('card.previews.dart', 'DrinkCard(', {'type': type, 'name': name});
          expect(r.error?.message, contains(r"', $ or \ in the name"), reason: '$type $name');
        }
        final r = await compute('card.previews.dart', 'DrinkCard(', {'type': type, 'name': 'Say "5"'});
        expect(r.newContent, contains("name: 'Say \"5\"'"), reason: '$type: ${r.error}');
      }
    });

    test('are the constants and finals of the class, and entries of constant lists', () async {
      final info = await engine.preview(InspectRequest(file: at('card.previews.dart'), offset: previews.indexOf('DrinkCard(')));
      expect(info['ok'], isTrue, reason: '$info');
      final params = {for (final m in (info['parameters'] as List).cast<Map>()) m['name']: m};
      expect([for (final s in (params['drink']!['samples'] as List).cast<Map>()) (s['code'], s['label'])], [
        ('drinks[0]', 'Espresso'),
        ('drinks[1]', "Barista's"),
        ('special', 'Special'),
        ('later', 'later'),
        ('Menu.featured', 'Featured'),
      ]);
      expect(params['drink'], allOf(containsPair('kind', 'object'), containsPair('editable', true), isNot(contains('reason'))));
      expect([for (final s in (params['others']!['samples'] as List).cast<Map>()) s['code']], ['drinks']);
    });

    Future<TransformResult> pick(String code, {String name = 'drink'}) => compute('card.previews.dart', 'DrinkCard(', {
          'type': 'setPreviewArgument',
          'name': name,
          'value': {'kind': 'object', 'value': code, 'library': 'package:engine_fixtures/data/menu.dart'},
        });

    test('are passed with their import, and every one offered compiles', () async {
      final r = await pick('drinks[1]');
      expect(r.ok, isTrue, reason: '${r.error}');
      expect(r.newContent, previews
          .replaceFirst("import 'models.dart';", "import 'data/menu.dart';\nimport 'models.dart';")
          .replaceFirst("const DrinkCard(drink: Drink('x', name: 'Inline'))", 'DrinkCard(drink: drinks[1])'));
      undone(r);
      for (final code in ['drinks[0]', 'special', 'later', 'Menu.featured']) {
        final r = await pick(code);
        expect(r.ok, isTrue, reason: '$code: ${r.error}');
      }
      final list = await pick('drinks', name: 'others');
      expect(list.newContent, contains("Widget card() => const DrinkCard(\n  drink: Drink('x', name: 'Inline'),\n  others: drinks,\n);\n"));
    });

    test('only the ones offered are written', () async {
      final r = await pick('drinks[7]');
      expect(r.error!.message, contains('drinks[7] is not in your app'));
    });
  });
}
