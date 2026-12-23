import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Phase 7 S7 across files: call sites in other files, the app theme in a new
/// previews file, and what inspect says about the component around a widget.
void main() {
  final engine = TransformEngine();
  // A package of its own (the fixtures' dependencies, copied config), so the
  // theme file below doesn't leak into the golden cases running in parallel.
  final pkg = Directory(p.join('test', '.s7_pkg'));
  final lib = Directory(p.join(pkg.path, 'lib'));
  late String banner, screen;

  setUpAll(() {
    if (pkg.existsSync()) pkg.deleteSync(recursive: true);
    lib.createSync(recursive: true);
    Directory(p.join(pkg.path, '.dart_tool')).createSync();
    for (final f in ['pubspec.yaml', 'analysis_options.yaml', p.join('.dart_tool', 'package_config.json')]) {
      File(p.join('test', 'fixtures', f)).copySync(p.join(pkg.path, f));
    }
    banner = p.join(lib.path, 'banner.dart');
    screen = p.join(lib.path, 'screen.dart');
    File(p.join(lib.path, 'theme.dart')).writeAsStringSync('''
import 'package:flutter/material.dart';

final appTheme = ThemeData(useMaterial3: true);
''');
    File(banner).writeAsStringSync('''
import 'package:flutter/material.dart';

class Banner2 extends StatelessWidget {
  const Banner2({super.key});

  @override
  Widget build(BuildContext context) {
    return Text('Sale', style: TextStyle(fontSize: 14));
  }
}
''');
    File(screen).writeAsStringSync('''
import 'package:flutter/material.dart';

import 'banner.dart';

class Screen extends StatelessWidget {
  const Screen({super.key});

  @override
  Widget build(BuildContext context) {
    return Column(children: [Banner2(), Padding(padding: EdgeInsets.all(8), child: Text('Body'))]);
  }
}
''');
  });

  tearDownAll(() async {
    await engine.dispose();
    pkg.deleteSync(recursive: true);
  });

  test('add parameter updates call sites in other files', () async {
    final text = File(banner).readAsStringSync();
    final r = await engine.compute(TransformRequest(
      file: banner,
      offset: text.indexOf("Text('Sale'"),
      operation: VisualOperation.fromJson({'type': 'addComponentParameter', 'argument': 'text', 'name': 'label'}),
    ));
    expect(r.ok, isTrue, reason: '${r.error}');
    expect(r.newContent, contains('Text(label,'));
    expect(r.callSites, 1);
    expect(r.otherFiles.map((f) => p.basename(f.path)), ['screen.dart']);
    expect(r.otherFiles.single.newContent, contains("Banner2(label: 'Sale')"));
    expect(r.toJson()['otherFiles'], hasLength(1));
    expect(r.diff, contains('screen.dart'));
    expect(File(screen).readAsStringSync(), isNot(contains('label:')), reason: 'compute never writes');
  });

  test('create component writes a themed preview next to the file', () async {
    final text = File(screen).readAsStringSync();
    final r = await engine.compute(TransformRequest(
      file: screen,
      offset: text.indexOf('Padding('),
      operation: VisualOperation.fromJson({'type': 'extractWidget', 'name': 'BodyBox'}),
    ));
    expect(r.ok, isTrue, reason: '${r.error}');
    final previews = r.otherFiles.single;
    expect(p.basename(previews.path), 'body_box.previews.dart');
    expect(previews.created, isTrue);
    expect(previews.newContent, contains("import 'theme.dart';"));
    expect(previews.newContent, contains('PreviewThemeData bodyBoxPreviewTheme() =>\n    PreviewThemeData(materialLight: appTheme, materialDark: appTheme);'));
    expect(previews.newContent, contains("@Preview(group: 'BodyBox', name: 'BodyBox', theme: bodyBoxPreviewTheme)"));
    expect(previews.newContent, contains('Widget bodyBoxPreview() => BodyBox();'));
    expect(File(previews.path).existsSync(), isFalse, reason: 'compute never writes');
  });

  test('a file created after the context read the package is seen (previews written by the editor)', () async {
    final previews = File(p.join(lib.path, 'banner2.previews.dart'));
    // Resolve once while the file does not exist, then create it on disk.
    final text0 = File(banner).readAsStringSync();
    await engine.inspect(InspectRequest(file: banner, offset: text0.indexOf("Text('Sale'")));
    previews.writeAsStringSync('''
import 'package:flutter/widgets.dart';
import 'package:flutter/widget_previews.dart';

import 'banner.dart';

@Preview(name: 'Banner2')
Widget banner2Preview() => Banner2();
''');
    addTearDown(previews.deleteSync);
    final text = File(banner).readAsStringSync();
    final r = await engine.compute(TransformRequest(
      file: banner,
      offset: text.indexOf("Text('Sale'"),
      operation: VisualOperation.fromJson({'type': 'addComponentParameter', 'argument': 'text', 'name': 'caption'}),
    ));
    expect(r.ok, isTrue, reason: '${r.error}');
    expect(r.callSites, 2);
    expect(r.otherFiles.map((f) => p.basename(f.path)).toSet(), {'screen.dart', 'banner2.previews.dart'});
  });

  test('inspect describes the component around a widget', () async {
    final text = File(banner).readAsStringSync();
    final r = await engine.inspect(InspectRequest(file: banner, offset: text.indexOf("Text('Sale'")));
    final component = r.toJson()['component'] as Map;
    expect(component['className'], 'Banner2');
    expect(component['kind'], 'stateless');
    expect(component['parameters'], [
      {'argument': 'text', 'text': "'Sale'", 'type': 'String'},
    ]);
  });
}
