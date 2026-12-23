import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Phase 7 S3: editing a token at its definition, and listing tokens.
void main() {
  final engine = TransformEngine();
  tearDownAll(engine.dispose);
  final tokensFile = p.absolute('test', 'fixtures', 'lib', 'fixture_tokens.dart');

  Future<TransformResult> setValue(String file, String find, String token, String hex) {
    final content = File(file).readAsStringSync();
    return engine.compute(TransformRequest(
      file: file,
      offset: content.indexOf(find),
      operation: VisualOperation.fromJson({'type': 'setTokenValue', 'token': token, 'value': hex}),
      content: content,
      expectedSha256: sha256Of(content),
    ));
  }

  test('the value is replaced at the definition; nothing else changes', () async {
    final result = await setValue(tokensFile, 'caramel', 'FixtureColors.caramel', '#FFAA5500');
    expect(result.ok, isTrue, reason: result.error?.toString());
    expect(result.edits, hasLength(1));
    expect(result.newContent, contains('static const caramel = Color(0xFFAA5500);'));
    expect(result.newContent, contains('static const espresso = Color(0xFF3E2723);'));
    expect(result.target?.line, 6);
  });

  test('the same value is a no-op; a request from another file is refused', () async {
    final same = await setValue(tokensFile, 'brandRed', 'brandRed', '#FFD32F2F');
    expect(same.ok, isTrue);
    expect(same.edits, isEmpty);
    final elsewhere = await setValue(p.absolute('test', 'fixtures', 'cases', '150_token_to_token', 'input.dart'), 'FilledButton', 'FixtureColors.caramel', '#FF000000');
    expect(elsewhere.ok, isFalse);
    expect(elsewhere.error?.code, ErrorCode.invalidRequest);
  });

  test('tokens are listed with their values; uses are counted by the project index alone', () {
    final listed = engine.tokens(tokensFile);
    expect(listed['ok'], isTrue);
    final tokens = (listed['tokens'] as List).cast<Map<String, Object?>>();
    final caramel = tokens.firstWhere((t) => t['name'] == 'FixtureColors.caramel');
    expect(caramel['value'], '#FFC67C4E');
    expect(caramel['line'], 6);
    expect(caramel['library'], 'package:engine_fixtures/fixture_tokens.dart');
    expect(caramel.containsKey('uses'), isFalse);
  });
}
