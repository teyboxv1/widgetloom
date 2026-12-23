import 'package:dart_runtime/dart_runtime.dart';
import 'package:test/test.dart';

void main() {
  GlobalLayout parse(Map<String, Object?> rects) => GlobalLayout.fromJson(rects.keys.toList(),
      {'rects': rects.values.toList(), 'dpr': 2, 'physicalWidth': 800, 'physicalHeight': 1600});

  test('a widget that is not painted keeps its box and has an empty visible part', () {
    final r = parse({'cart': [0, 0, 400, 700, 0, 0, 400, 700, false]}).rects['cart']!;
    expect(r.painted, isFalse);
    expect(r.box, [0, 0, 400, 700]);
    expect(r.visible.sublist(2), [0, 0]);
  });

  test('a widget scrolled out of view has an empty visible part and is still painted', () {
    final r = parse({'item': [0, 900, 400, 50, 0, 900, 400, -200, true]}).rects['item']!;
    expect(r.painted, isTrue);
    expect(r.visible.sublist(2), [0, 0]);
  });

  test('a painted widget keeps its clipped part; one without a rect is left out', () {
    final layout = parse({'home': [0, 0, 400, 700, 0, 20, 400, 680, true], 'gone': null});
    expect(layout.rects.keys, ['home']);
    expect(layout.rects['home']!.visible, [0, 20, 400, 680]);
    expect(layout.devicePixelRatio, 2);
  });

  test('what a widget paints itself: the whole box, a part of it or nothing; and its words', () {
    final layout = parse({
      'card': [0, 0, 400, 100, 0, 0, 400, 100, true, true, false, null],
      'margin': [0, 0, 400, 100, 0, 0, 400, 100, true, [10, 10, 380, 80], false, null],
      'title': [0, 0, 40, 10, 0, 0, 40, 10, true, null, true, 'Popular now'],
    });
    expect(layout.rects['margin']!.fills, [10, 10, 380, 80]);
    expect(layout.rectsJson(), {
      'card': {'box': [0, 0, 400, 100], 'visible': [0, 0, 400, 100], 'fills': true},
      'margin': {'box': [0, 0, 400, 100], 'visible': [0, 0, 400, 100], 'fills': [10, 10, 380, 80]},
      'title': {'box': [0, 0, 40, 10], 'visible': [0, 0, 40, 10], 'solid': true, 'text': 'Popular now'},
    });
  });

  test('a label is one short line of words', () {
    expect(shortLabel(' Buy one,\n  get one  '), 'Buy one, get one');
    expect(shortLabel('\u{E5CA} \uFFFC'), isNull);
    expect(shortLabel('word ' * 100), allOf(hasLength(labelLength + 1), endsWith('…')));
    expect(shortLabel('☕' * 80), '☕' * 80);
  });

  test('the layout expression survives being sent on one line', () {
    final source = InspectorClient.rectsExpression(['inspector-1', 'inspector-2']);
    expect(source, contains("<String>['inspector-1','inspector-2']"));
    // Lines are joined with spaces: a comment would swallow the rest.
    expect(source, isNot(contains('//')));
  });
}
