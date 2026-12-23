import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Fill in a Row, Column or Flex (UX-003): what `inspect` says about the
/// place of a widget, and that Fill and back is exact.
void main() {
  final engine = TransformEngine();
  final scratch = Directory(p.join('test', 'fixtures', '_flex_fill'));
  tearDownAll(() async {
    await engine.dispose();
    if (scratch.existsSync()) scratch.deleteSync(recursive: true);
  });

  const header = "import 'package:flutter/material.dart';\n\n";
  String view(String body) => '${header}Widget view(Axis axis) => $body;\n';
  var n = 0;
  String write(String source) {
    scratch.createSync(recursive: true);
    final path = p.join(scratch.path, 'f${n++}.dart');
    File(path).writeAsStringSync(source);
    return path;
  }

  Future<Map<String, Object?>?> flexOf(String body, [String find = 'Container(']) async {
    final source = view(body);
    final result = await engine.inspect(InspectRequest(file: write(source), offset: source.indexOf(find)));
    expect(result.ok, isTrue, reason: result.error?.toString());
    return result.toJson()['flex'] as Map<String, Object?>?;
  }

  test('inspect says where a widget sits in a flex', () async {
    expect(await flexOf('Row(children: [Container()])'), {'parent': 'Row', 'axis': 'width'});
    expect(await flexOf('Column(children: [for (final _ in [1, 2]) Container()])'), {'parent': 'Column', 'axis': 'height'});
    expect(await flexOf('Column(children: [...[Container()], axis == Axis.vertical ? Text("a") : Container(width: 1)])', 'Container(width'),
        {'parent': 'Column', 'axis': 'height'});
    expect(await flexOf('Flex(direction: Axis.vertical, children: [Container()])'), {'parent': 'Flex', 'axis': 'height'});
    expect(await flexOf('Flex(direction: axis, children: [Container()])'), {'parent': 'Flex'});
    expect(await flexOf('Row(children: [Expanded(child: Container())])'),
        {'parent': 'Row', 'axis': 'width', 'inside': 'Expanded', 'plain': true});
    expect(await flexOf('Row(children: [Expanded(flex: 2, child: Container())])'),
        {'parent': 'Row', 'axis': 'width', 'inside': 'Expanded', 'plain': false});
    expect(await flexOf('Row(children: [Flexible(child: Container())])'),
        {'parent': 'Row', 'axis': 'width', 'inside': 'Flexible', 'plain': false});
    expect(await flexOf('Row(children: [Padding(padding: EdgeInsets.zero, child: Container())])'),
        {'parent': 'Row', 'axis': 'width', 'through': 'Padding'});
  });

  test('inspect says nothing where the file does not show it', () async {
    expect(await flexOf('Center(child: Container())'), isNull);
    expect(await flexOf('Row(children: [Builder(builder: (_) => Container())])'), isNull);
    expect(await flexOf('Row(children: [Expanded(child: Padding(padding: EdgeInsets.zero, child: Container()))])'), isNull);
    expect(await flexOf('Wrap(children: [Container()])'), isNull);
    // Only widgets with a Fill mode get a place.
    expect(await flexOf("Row(children: [Text('a')])", 'Text('), isNull);
  });

  test('Fill, then Fixed, then undo of both gives the source back', () async {
    final source = view('Row(\n  children: [\n    Container(\n      width: 44,\n      height: 44,\n    ),\n  ],\n)');
    final path = write(source);
    final filled = await engine.compute(TransformRequest(
        file: path, offset: source.indexOf('Container('), operation: const SetDimension('width', double.infinity, expand: true)));
    expect(filled.ok, isTrue, reason: filled.error?.toString());
    expect(filled.expanded, 'added');
    expect(filled.newContent!.replaceAll(RegExp(r'\s'), ''), contains('Expanded(child:Container(height:44))'));
    expect(filled.toJson()['expanded'], 'added');

    final fixed = await engine.compute(TransformRequest(
        file: path,
        content: filled.newContent,
        offset: filled.newContent!.indexOf('Container('),
        operation: const SetDimension('width', 44)));
    expect(fixed.expanded, 'removed');
    expect(fixed.newContent, isNot(contains('Expanded')));
    expect(applyEdits(fixed.newContent!, reverseEdits(filled.newContent!, fixed.edits)), filled.newContent);
    expect(applyEdits(filled.newContent!, reverseEdits(source, filled.edits)), source);
  });

  test('Fill that needs an Expanded is refused when the flex is not in sight', () async {
    for (final body in ['Row(children: [Builder(builder: (_) => Container())])', 'Column(children: [Container()])']) {
      final source = view(body);
      final result = await engine.compute(TransformRequest(
          file: write(source), offset: source.indexOf('Container('), operation: const SetDimension('width', double.infinity, expand: true)));
      expect(result.ok, isFalse);
      expect(result.error!.message, contains('written in another part of the code'));
    }
  });

  test('a widget that already fills through Expanded needs no change', () async {
    final source = view('Row(children: [Expanded(child: Container(width: 44))])');
    final result = await engine.compute(TransformRequest(
        file: write(source), offset: source.indexOf('Container('), operation: const SetDimension('width', double.infinity)));
    expect(result.ok, isTrue);
    expect(result.edits, isEmpty);
  });
}
