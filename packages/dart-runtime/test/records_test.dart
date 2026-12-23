import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

void main() {
  late Directory pkg;
  late String main, screen;

  setUpAll(() {
    pkg = Directory.systemTemp.createTempSync('fc_records_');
    File(p.join(pkg.path, 'pubspec.yaml')).writeAsStringSync('name: demo\n');
    main = p.join(pkg.path, 'lib', 'main.dart');
    screen = p.join(pkg.path, 'lib', 'screens', 'login_screen.dart');
    File(main)
      ..createSync(recursive: true)
      ..writeAsStringSync('class MyApp extends StatelessWidget {}\n');
    File(screen)
      ..createSync(recursive: true)
      ..writeAsStringSync('class LoginScreen extends StatefulWidget {}\n'
          'class _LoginScreenState extends State<LoginScreen> {}\n');
  });

  tearDownAll(() => pkg.deleteSync(recursive: true));

  Map<String, Object?> node(String type, String id,
          {String? file, int line = 1, int column = 1, List<Map<String, Object?>> children = const []}) =>
      {
        'widgetRuntimeType': type,
        'description': type,
        'valueId': id,
        'createdByLocalProject': file != null,
        if (file != null)
          'creationLocation': {'file': Uri.file(file).toString(), 'line': line, 'column': column},
        'children': children,
      };

  test('classifies editable, repeated, custom and unsupported widgets', () {
    final root = WidgetNode.parse(node('MyApp', 'i0', file: main, line: 6, children: [
      node('MaterialApp', 'i1', file: main, line: 14, children: [
        node('LoginScreen', 'i2', file: main, line: 18, children: [
          node('Column', 'i3', file: screen, line: 30, children: [
            node('Padding', 'i4', file: screen, line: 45, column: 11, children: [
              node('Semantics', 'f1', children: [
                node('ElevatedButton', 'i5', file: screen, line: 47, column: 20),
              ]),
            ]),
            node('ListView', 'i6', file: screen, line: 53, children: [
              for (var i = 0; i < 3; i++)
                node('ChoiceChip', 'lt$i', file: screen, line: 55, column: 37, children: [
                  node('Text', 'tx$i', file: screen, line: 56, column: 24),
                ]),
            ]),
          ]),
        ]),
      ]),
    ]));

    final index = ProjectClassIndex();
    final tree = widgetRecords(root, (file) => index.classesIn(packageRootOf(file)!));
    final byId = {for (final r in tree.records) r['runtimeId']: r};

    expect(tree.rootIds, ['i0']);
    expect(byId.containsKey('f1'), isFalse, reason: 'framework nodes are dropped');
    expect(byId['i5']!['parentRuntimeId'], 'i4', reason: 're-parented past Semantics');

    expect(byId['i0']!['editKind'], EditKind.custom);
    expect(byId['i2']!['editKind'], EditKind.custom);
    expect(byId['i2']!['unsupportedReason'], contains('your own widget'));
    expect(byId['i1']!['editKind'], EditKind.unsupported);
    expect(byId['i3']!['editKind'], EditKind.editable);
    expect(byId['i3']!['supportedOperations'], containsAll(['setAlignment', 'reorderChild']));
    expect(byId['lt0']!['editKind'], EditKind.unsupported, reason: 'ChoiceChip has no visual operations');

    expect(byId['i4']!['editKind'], EditKind.editable);
    expect(byId['i4']!['editable'], isTrue);
    expect(byId['i4']!['supportedOperations'],
        containsAll(['setPadding', 'deleteWidget', 'wrapWidget', 'unwrapWidget']));
    expect(byId['i5']!['editKind'], EditKind.editable);

    for (var i = 0; i < 3; i++) {
      final text = byId['tx$i']!;
      expect(text['editKind'], EditKind.repeated);
      // 6A: shared widgets are editable; the host previews every edit of them.
      expect(text['editable'], isTrue);
      expect(text['supportedOperations'], containsAll(['setTextStyle', 'setColor']));
      expect(text.containsKey('unsupportedReason'), isFalse);
      expect(text['repeatCount'], 3);
      expect(text['repeatIndex'], i);
      expect(byId['lt$i']!['repeatCount'], 3);
    }
    expect(byId['i4']!['repeatCount'], 1);
  });

  test('a Text comes with the first words it shows; nothing else does', () {
    final root = WidgetNode.parse(node('Column', 'i0', file: main, children: [
      node('Text', 'i1', file: main, line: 2)..['textPreview'] = 'Popular\nnow',
      node('MyApp', 'i2', file: main, line: 3)..['textPreview'] = 'its first text',
      node('Text', 'i3', file: main, line: 4),
    ]));
    final tree = widgetRecords(root, (_) => const {});
    expect([for (final r in tree.records) r['text']], [null, 'Popular now', null, null]);
  });

  test('project class index picks up new classes when files change', () async {
    final index = ProjectClassIndex();
    expect(index.classesIn(pkg.path), containsAll(['MyApp', 'LoginScreen']));
    final extra = File(p.join(pkg.path, 'lib', 'card.dart'))
      ..writeAsStringSync('class ProfileCard {}\n');
    expect(index.classesIn(pkg.path), contains('ProfileCard'));
    extra.deleteSync();
    expect(index.classesIn(pkg.path), isNot(contains('ProfileCard')));
  });
}
