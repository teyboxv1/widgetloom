import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// `engine.preview`: what the S5 parameters panel and cell properties read.
void main() {
  final engine = TransformEngine();
  tearDownAll(engine.dispose);
  final file = p.join('test', 'fixtures', 'cases', '157_preview_add_variant_named', 'input.dart');
  final input = File(file).readAsStringSync();

  Future<Map<String, Object?>> at(String find) =>
      engine.preview(InspectRequest(file: file, offset: input.indexOf(find)));

  test('describes the annotation and the parameters of a preview', () async {
    final r = await at("Tag(label: 'Hot'");
    expect(r['ok'], isTrue, reason: '$r');
    expect(r['functionName'], 'tagDark');
    expect(r['widgetType'], 'Tag');
    final annotation = r['annotation'] as Map;
    expect(annotation['name'], 'Dark');
    expect(annotation['group'], 'Tag');
    expect(annotation['size'], {'width': 120.0, 'height': 40.0});
    expect(annotation['brightness'], 'dark');
    expect(annotation['hasTheme'], isFalse);
    final params = {for (final m in (r['parameters'] as List).cast<Map>()) m['name']: m};
    expect(params.keys, ['label', 'count', 'selected', 'color', 'align', 'onTap']);
    expect(params['label'], containsPair('kind', 'string'));
    expect(params['label']!['argument'], {'text': "'Hot'", 'kind': 'string', 'value': 'Hot'});
    expect(params['count'], allOf(containsPair('defaultValue', '0'), containsPair('editable', true)));
    expect(params['color']!['argument'], containsPair('value', '#FF112233'));
    expect(params['color'], containsPair('nullable', true));
    expect(params['align']!['options'], contains('TextAlign.center'));
    expect(params['align']!['argument'], containsPair('value', 'TextAlign.center'));
    expect(params['selected'], allOf(containsPair('kind', 'bool'), isNot(contains('argument'))));
    expect(params['onTap'], allOf(containsPair('editable', false), contains('reason')));
  });

  test('refuses a widget that is not returned by a @Preview function', () async {
    final r = await at('Text(');
    expect(r['ok'], isFalse);
    expect((r['error'] as Map)['code'], 'unsupportedOperation');
  });
}
