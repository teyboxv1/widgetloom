import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Scratch files live inside the fixture package so they resolve against
/// Flutter like real project files.
final scratchDir = Directory(p.join('test', 'fixtures', '_scratch'));

String scratchCopy(String caseName, String fileName, {bool crlf = false}) {
  scratchDir.createSync(recursive: true);
  var content = File(p.join('test', 'fixtures', 'cases', caseName, 'input.dart'))
      .readAsStringSync();
  if (crlf) content = content.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n');
  final path = p.join(scratchDir.path, fileName);
  File(path).writeAsStringSync(content);
  return path;
}

void main() {
  final engine = TransformEngine();
  tearDownAll(() {
    if (scratchDir.existsSync()) scratchDir.deleteSync(recursive: true);
  });

  test('apply writes the edit; reverse edits restore the file byte for byte',
      () async {
    final path = scratchCopy('01_padding_all_const', 'apply_case.dart');
    final original = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: original.indexOf('Padding('),
      operation: const SetPadding(EdgeValues.all(20)),
      expectedSha256: sha256Of(original),
    ));
    expect(result.ok, isTrue, reason: result.error?.toString());

    final undo = TransformEngine.applyToDisk(result);
    final written = File(path).readAsStringSync();
    expect(written, contains('EdgeInsets.all(20)'));
    expect(countLines(original, written), (removed: 1, added: 1));
    expect(File('$path.fc-tmp').existsSync(), isFalse);

    File(path).writeAsStringSync(applyEdits(written, undo));
    expect(File(path).readAsStringSync(), original);
  });

  test('setSize replaces and inserts in one result; undo is byte for byte',
      () async {
    final path = scratchCopy('52_setsize_sizedbox_replace_and_insert', 'size_case.dart');
    final original = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: original.indexOf('SizedBox('),
      operation: const SetSize(width: 120, height: 48),
      expectedSha256: sha256Of(original),
    ));
    expect(result.ok, isTrue, reason: result.error?.toString());
    final undo = TransformEngine.applyToDisk(result);
    final written = File(path).readAsStringSync();
    expect(written, allOf(contains('width: 120.0'), contains('height: 48')));
    File(path).writeAsStringSync(applyEdits(written, undo));
    expect(File(path).readAsStringSync(), original);
  });

  test('stale request (expectedSha256 mismatch) is refused, file untouched',
      () async {
    final path = scratchCopy('01_padding_all_const', 'stale_request.dart');
    final original = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: original.indexOf('Padding('),
      operation: const SetPadding(EdgeValues.all(20)),
      expectedSha256: sha256Of('something older'),
    ));
    expect(result.error?.code, ErrorCode.staleSource);
    expect(File(path).readAsStringSync(), original);
  });

  test('file edited after compute: applyToDisk refuses, user edit kept',
      () async {
    final path = scratchCopy('01_padding_all_const', 'stale_apply.dart');
    final original = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: original.indexOf('Padding('),
      operation: const SetPadding(EdgeValues.all(20)),
    ));
    expect(result.ok, isTrue);

    final userEdit = original.replaceFirst("'Submit'", "'Send'");
    File(path).writeAsStringSync(userEdit);
    expect(
      () => TransformEngine.applyToDisk(result),
      throwsA(isA<EngineException>()
          .having((e) => e.code, 'code', ErrorCode.staleSource)),
    );
    expect(File(path).readAsStringSync(), userEdit);
  });

  test('CRLF files keep CRLF line endings on insert', () async {
    final path = scratchCopy('17_container_insert_padding', 'crlf_case.dart',
        crlf: true);
    final original = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: original.indexOf('Container('),
      operation: const SetPadding(EdgeValues.all(16)),
    ));
    expect(result.ok, isTrue, reason: result.error?.toString());
    final out = result.newContent!;
    expect(out.replaceAll('\r\n', '').contains('\n'), isFalse,
        reason: 'no bare LF may be introduced');
    expect(out, contains('padding: const EdgeInsets.all(16),\r\n'));
    expect(result.changedLines, 1);
  });

  test('unsaved editor content is analysed instead of the file on disk',
      () async {
    final path = scratchCopy('01_padding_all_const', 'dirty_buffer.dart');
    final onDisk = File(path).readAsStringSync();
    final buffer = onDisk.replaceFirst("'Submit'", "'Send now'");
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: buffer.indexOf('Padding('),
      operation: const SetPadding(EdgeValues.all(20)),
      content: buffer,
    ));
    expect(result.ok, isTrue, reason: result.error?.toString());
    expect(result.sourceSha256, sha256Of(buffer));
    expect(result.newContent, contains("'Send now'"));
    expect(result.newContent, contains('EdgeInsets.all(20)'));
    expect(File(path).readAsStringSync(), onDisk, reason: 'never writes');

    final again = await engine.compute(TransformRequest(
      file: path,
      offset: onDisk.indexOf('Padding('),
      operation: const SetPadding(EdgeValues.all(20)),
    ));
    expect(again.sourceSha256, sha256Of(onDisk),
        reason: 'overlay must be removed after the request');
  });

  test('files outside the workspace root are refused', () async {
    final path = scratchCopy('01_padding_all_const', 'outside.dart');
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: 0,
      operation: const SetPadding(EdgeValues.all(20)),
      workspaceRoot: p.join('test', 'fixtures', 'cases'),
    ));
    expect(result.error?.code, ErrorCode.outsideWorkspace);
  });

  test('line/column (1-based, as in creationLocation) resolves the widget',
      () async {
    final path = p.join('test', 'fixtures', 'cases', '01_padding_all_const',
        'input.dart');
    final result = await engine.compute(TransformRequest(
      file: path,
      line: 10,
      column: 12,
      operation: const SetPadding(EdgeValues.all(20)),
    ));
    expect(result.ok, isTrue, reason: result.error?.toString());
    expect(result.target!.widgetType, 'Padding');
    expect(result.target!.line, 10);
  });

  test('location that is not a constructor call is refused', () async {
    final path = p.join('test', 'fixtures', 'cases', '01_padding_all_const',
        'input.dart');
    final result = await engine.compute(TransformRequest(
      file: path,
      line: 1,
      column: 1,
      operation: const SetPadding(EdgeValues.all(20)),
    ));
    expect(result.error?.code, ErrorCode.noWidgetAtLocation);
  });

  test('operation not supported by the widget is refused with a reason',
      () async {
    final path = p.join('test', 'fixtures', 'cases', '04_sizedbox_add_height',
        'input.dart');
    final content = File(path).readAsStringSync();
    final result = await engine.compute(TransformRequest(
      file: path,
      offset: content.indexOf('SizedBox('),
      operation: const SetPadding(EdgeValues.all(20)),
    ));
    expect(result.error?.code, ErrorCode.unsupportedOperation);
    expect(result.error!.message, contains('padding of a SizedBox'));
  });

  test('malformed operations are typed refusals', () {
    for (final json in [
      {'type': 'reorderChild'},
      {'type': 'reorderChild', 'targetIndex': -1, 'childOffset': 3},
      {'type': 'setColor', 'property': 'color', 'value': '#fff'},
      {'type': 'setColor', 'property': 'borderColor', 'value': '#FFFFFF'},
      {'type': 'setAlignment', 'axis': 'cross', 'value': 'spaceBetween'},
      {'type': 'setAlignment', 'axis': 'diagonal', 'value': 'center'},
      {'type': 'setSize'},
      {'type': 'setSize', 'width': -1},
      {'type': 'setSize', 'width': 10, 'height': '20'},
      {'type': 'setPosition', 'width': -4},
      {'type': 'setFlex'},
      {'type': 'setFlex', 'flex': 0},
      {'type': 'setFlex', 'flex': 1.5},
      {'type': 'setFlex', 'fit': 'stretch'},
      {'type': 'setAlignment2D', 'value': 'middle'},
      {'type': 'setSpacing', 'value': -1},
      {'type': 'setMargin', 'value': {'left': 1}},
    ]) {
      expect(
        () => VisualOperation.fromJson(json),
        throwsA(isA<EngineException>()
            .having((e) => e.code, 'code', ErrorCode.invalidOperation)),
        reason: '$json',
      );
    }
    expect((VisualOperation.fromJson(
                {'type': 'setColor', 'property': 'color', 'value': '#3366cc'})
            as SetColor)
        .literal, 'Color(0xFF3366CC)');
  });
}
