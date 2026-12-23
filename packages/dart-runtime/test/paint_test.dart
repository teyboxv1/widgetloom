@Timeout(Duration(minutes: 4))
library;

import 'dart:convert';
import 'dart:io';

import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// What the layout reply says about each widget (what it paints itself, its
/// words), against real Flutter: headless, no app is started. Brew's own
/// screens are the main case.
void main() {
  late Directory dir;

  setUpAll(() async {
    dir = Directory.systemTemp.createTempSync('fc_paint');
    File(p.join(dir.path, 'pubspec.yaml')).writeAsStringSync('''
name: paint_check
publish_to: none
environment:
  sdk: ^3.8.0
dependencies:
  flutter:
    sdk: flutter
dev_dependencies:
  flutter_test:
    sdk: flutter
flutter:
  uses-material-design: true
''');
    final brew = Directory(p.join('..', '..', 'examples', 'brew_app', 'lib'));
    for (final f in brew.listSync(recursive: true).whereType<File>()) {
      final to = File(p.join(dir.path, 'lib', p.relative(f.path, from: brew.path)))..createSync(recursive: true);
      f.copySync(to.path);
    }
    final flutter = Platform.isWindows ? 'flutter.bat' : 'flutter';
    final get = await Process.run(flutter, ['pub', 'get', '--offline'], workingDirectory: dir.path, runInShell: Platform.isWindows);
    expect(get.exitCode, 0, reason: '${get.stdout}\n${get.stderr}');

    // The imports of the library it is evaluated in: a class that is not in scope there must not compile here.
    final config = jsonDecode(File(p.join(dir.path, '.dart_tool', 'package_config.json')).readAsStringSync()) as Map;
    final root = (config['packages'] as List).cast<Map>().firstWhere((e) => e['name'] == 'flutter')['rootUri'] as String;
    final library = File(p.join(Uri.parse(root).toFilePath(), 'lib', 'src', 'widgets', 'widget_inspector.dart')).readAsStringSync();
    final imports = RegExp(r"^import '([^']+)'[^;]*;", multiLine: true).allMatches(library).map((m) {
      final uri = m[1]!;
      return uri.contains(':') ? m[0]! : m[0]!.replaceFirst(uri, 'package:flutter/src/widgets/$uri');
    });
    expect(imports.length, greaterThan(10));
    String body(String expression) => expression.replaceAll('\n', ' ').replaceAll("<String>['ID']", 'ids');
    File(p.join(dir.path, 'test', 'expression.dart'))
      ..createSync(recursive: true)
      ..writeAsStringSync('''
${imports.join('\n')}
import 'package:flutter/src/widgets/widget_inspector.dart';

String rects(List<String> ids) => ${body(InspectorClient.rectsExpression(['ID']))};

String overflows(List<String> ids) => ${body(InspectorClient.overflowExpression(['ID']))};
''');
    File(p.join('test', 'fixtures', 'paint_app.dart.txt')).copySync(p.join(dir.path, 'test', 'app_test.dart'));
    final run = await Process.run(flutter, ['test', '--no-pub'], workingDirectory: dir.path, runInShell: Platform.isWindows);
    expect(run.exitCode, 0, reason: '${run.stdout}\n${run.stderr}');
  });

  tearDownAll(() => dir.deleteSync(recursive: true));

  ({List<Map<String, Object?>> records, GlobalLayout layout, double ms}) load(String name) {
    final json = jsonDecode(File(p.join(dir.path, name)).readAsStringSync()) as Map;
    final records = widgetRecords(WidgetNode.parse((json['tree'] as Map).cast()), (_) => const {'BrewApp', 'HomeScreen', 'CartScreen', 'ProfileScreen', 'DrinkCard'}).records;
    final layout = GlobalLayout.fromJson((json['ids'] as List).cast(), (json['layout'] as Map).cast());
    return (records: records, layout: layout, ms: json['ms'] as double);
  }

  test('the drink card: its Container paints the background, nothing around or between does', () {
    final brew = load('brew.json');
    final byId = {for (final r in brew.records) r['runtimeId'] as String: r};
    final card = brew.records.firstWhere((r) => r['widgetType'] == 'DrinkCard');
    WidgetRects of(Map<String, Object?> r) => brew.layout.rects[r['runtimeId']]!;
    Map<String, Object?> child(Map<String, Object?> r, [int i = 0]) => byId[(r['children'] as List)[i]]!;
    final padding = child(card), inkWell = child(padding), container = child(inkWell), row = child(container);
    expect([padding, inkWell, container, row].map((r) => r['widgetType']), ['Padding', 'InkWell', 'Container', 'Row']);
    for (final r in [card, padding, inkWell, row]) {
      expect((of(r).fills, of(r).solid), (null, false), reason: '${r['widgetType']}');
    }
    expect(of(container).fills, of(container).box);
    expect(of(inkWell).box, of(container).box, reason: 'the same place: only what is painted tells them apart');
    final title = brew.records.firstWhere((r) => brew.layout.rects[r['runtimeId']]?.text == 'Caramel Macchiato');
    expect((title['widgetType'], of(title).solid, title['text']), ('Text', true, 'Caramel Macchiato'));
    // Hidden tabs have words too, for the search, but paint nothing.
    final hidden = brew.layout.rects.values.where((r) => !r.painted);
    expect(hidden.where((r) => r.text != null), isNotEmpty);
    expect(hidden.where((r) => r.fills != null), isEmpty);

    final out = Platform.environment['FC_WRITE_FIXTURE'];
    if (out != null) File(out).writeAsStringSync(jsonEncode({'records': brew.records, 'rects': brew.layout.rectsJson()}));
  });

  for (final (name, least) in [('brew.json', 80), ('large.json', 2000)]) {
    test('the size of the reply: $name', () {
      final t = load(name);
      expect(t.records.length, greaterThan(least));
      final now = utf8.encode(jsonEncode(t.layout.rectsJson())).length;
      final before = utf8.encode(jsonEncode({
        for (final e in t.layout.rects.entries) e.key: {'box': e.value.box, 'visible': e.value.visible, if (!e.value.painted) 'painted': false},
      })).length;
      printOnFailure('$name: ${t.records.length} widgets, $before → $now bytes, ${t.ms} ms');
      // ignore: avoid_print
      print('$name: ${t.records.length} widgets, $before -> $now bytes (+${((now / before - 1) * 100).round()} %), ${t.ms} ms');
      final words = utf8.encode(jsonEncode([for (final r in t.records) if (r['text'] case final text?) {'text': text}])).length;
      final tree = utf8.encode(jsonEncode(t.records)).length;
      // ignore: avoid_print
      print('$name: tree reply $tree bytes, of which words $words');
      expect(words / tree, lessThan(0.1));
      expect(now / before, lessThan(1.35));
      expect(now / t.records.length, lessThan(250), reason: 'bytes per widget');
    });
  }
}
