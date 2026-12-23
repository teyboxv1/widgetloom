@Timeout(Duration(minutes: 4))
library;

import 'dart:io';

import 'package:dart_runtime/src/tab_route.dart';
import 'package:dart_runtime/src/inspector.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

void main() {
  test('an answer is a point or a known reason', () {
    expect(parseTabRoute({'x': 10, 'y': 2.5}), (x: 10.0, y: 2.5, why: null));
    expect(parseTabRoute({'why': 'route'}).why, 'route');
    expect(parseTabRoute({'why': 'something new'}).why, 'unsure');
    expect(parseTabRoute(null).why, 'unsure');
  });

  test('the expression survives being sent on one line, and takes only names and ids', () {
    final source = tabRouteExpression(runtimeId: 'inspector-1', className: r'My$Screen', own: ['A', '_B']);
    expect(source, isNot(contains('//')));
    expect(source, contains(r"'My\$Screen'"));
    expect(source, contains("<String>{'A','_B'}"));
    expect(() => tabRouteExpression(className: "x') + ('", own: []), throwsArgumentError);
    expect(() => tabRouteExpression(runtimeId: "a'b", className: 'A', own: []), throwsArgumentError);
    expect(() => tabRouteExpression(className: 'A', own: ["b'"]), throwsArgumentError);
  });

  // The expression itself, against real widgets: headless, no app is started.
  test('finds the destination of a tab in a real widget tree, and only then', () async {
    final dir = Directory.systemTemp.createTempSync('fc_tab_route');
    addTearDown(() => dir.deleteSync(recursive: true));
    String body(String? id) => tabRouteExpression(runtimeId: id, className: 'CLASS', own: ['Home', 'Cart', 'Profile', 'Detail', 'Shell'])
        .replaceAll('\n', ' ')
        .replaceAll("'ID'", 'id')
        .replaceAll("'CLASS'", 'name');
    File(p.join(dir.path, 'pubspec.yaml')).writeAsStringSync('''
name: tab_route_check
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
    final test = Directory(p.join(dir.path, 'test'))..createSync();
    File(p.join(test.path, 'expression.dart')).writeAsStringSync('''
import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

String present(String id, String name) => ${body('ID')};
String absent(String name) => ${body(null)};
String textStyle(String id) => ${InspectorClient.textStyleExpression('ID').replaceAll('\n', ' ').replaceAll("'ID'", 'id')};
''');
    File(p.join('test', 'fixtures', 'tab_route_app.dart.txt')).copySync(p.join(test.path, 'app_test.dart'));
    final flutter = Platform.isWindows ? 'flutter.bat' : 'flutter';
    final get = await Process.run(flutter, ['pub', 'get', '--offline'], workingDirectory: dir.path, runInShell: Platform.isWindows);
    expect(get.exitCode, 0, reason: '${get.stdout}\n${get.stderr}');
    final run = await Process.run(flutter, ['test', '--no-pub'], workingDirectory: dir.path, runInShell: Platform.isWindows);
    expect(run.exitCode, 0, reason: '${run.stdout}\n${run.stderr}');
  });
}
