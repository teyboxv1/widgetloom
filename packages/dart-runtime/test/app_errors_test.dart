import 'package:dart_runtime/dart_runtime.dart';
import 'package:test/test.dart';

const _block = '''
══╡ EXCEPTION CAUGHT BY RENDERING LIBRARY ╞═════════════════════════════════════════════════════════
The following assertion was thrown during performLayout():
BoxConstraints forces an infinite width.
These invalid constraints were provided to RenderDecoratedBox's layout() function by the following
function, which probably computed the invalid constraints in question:
  layout

The relevant error-causing widget was:
  Container Container:file:///C:/app/lib/screens/home_screen.dart:42:15

When the exception was thrown, this was the stack:
#0      BoxConstraints.debugAssertIsValid
════════════════════════════════════════════════════════════════════════════════════════════════════
''';

void main() {
  test('a whole report (web prints it as one message)', () {
    final e = AppErrorText().add('$_block\n').single;
    expect(e.summary, 'BoxConstraints forces an infinite width.');
    expect(e.library, 'rendering library');
    expect(e.context, 'during performLayout()');
    expect(e.widget, 'Container');
    expect(e.file, endsWith('home_screen.dart'));
    expect(e.line, 42);
    expect(e.repeated, isFalse);
  });

  test('the same report in pieces, mixed with other output', () {
    final parser = AppErrorText();
    final out = <AppError>[...parser.add('hello\n')];
    for (var i = 0; i < _block.length; i += 7) {
      out.addAll(parser.add(_block.substring(i, i + 7 > _block.length ? _block.length : i + 7)));
    }
    out.addAll(parser.add('bye\n'));
    expect(out.map((e) => e.summary), ['BoxConstraints forces an infinite width.']);
    expect(parser.pending, isFalse);
  });

  test('later errors are shortened by Flutter', () {
    final out = AppErrorText().add('${_block}Another exception was thrown: RenderBox was not laid out: RenderFlex#a1b2c\n');
    expect(out, hasLength(2));
    expect(out.last.summary, 'RenderBox was not laid out: RenderFlex#a1b2c');
    expect(out.last.repeated, isTrue);
    expect(out.last.library, isNull);
  });

  test('a report whose end never comes, and a wrapped first sentence', () {
    final parser = AppErrorText();
    expect(
        parser.add('══╡ EXCEPTION CAUGHT BY WIDGETS LIBRARY ╞══════\n'
            'The following StateError was thrown building HomeScreen(dirty, dependencies:\n'
            '[MediaQuery], state: _HomeState#1a2b3):\n'
            'Bad state: no cart\n'),
        isEmpty);
    expect(parser.pending, isTrue);
    final e = parser.flush().single;
    expect(e.summary, 'Bad state: no cart');
    expect(e.context, startsWith('building HomeScreen'));
    expect(parser.flush(), isEmpty);
  });

  test('ordinary output is not an error', () {
    expect(AppErrorText().add('flutter: exception handling is ready\n══════════════════════════\n'), isEmpty);
  });

  test('a Flutter.Error event', () {
    final e = AppError.fromEvent({
      'description': 'Exception caught by rendering library',
      'type': '_FlutterErrorDetailsNode',
      'errorsSinceReload': 2,
      'properties': [
        {'description': 'The following assertion was thrown during layout:', 'type': 'ErrorDescription', 'level': 'info'},
        {'description': 'A RenderFlex overflowed by 14 pixels on the right.', 'type': 'ErrorSummary', 'level': 'summary'},
        {
          'name': 'The relevant error-causing widget was',
          'type': 'DiagnosticsBlock',
          'children': [
            {'description': 'Row Row:file:///C:/app/lib/a.dart:12:5', 'type': 'ErrorDescription'},
          ],
        },
      ],
    })!;
    expect(e.summary, 'A RenderFlex overflowed by 14 pixels on the right.');
    expect(e.library, 'rendering library');
    expect(e.context, 'during layout');
    expect((e.widget, e.line), ('Row', 12));
    expect(e.repeated, isTrue);
    expect(AppError.fromEvent({'description': 'x'}), isNull);
  });

  test('the fill and overflow expressions survive being sent on one line', () {
    for (final make in [InspectorClient.fillExpression, InspectorClient.overflowExpression]) {
      final source = make(['inspector-1', 'inspector-2']);
      expect(source, contains("<String>['inspector-1','inspector-2']"));
      expect(source, isNot(contains('//')));
    }
  });

  test('the layout reply says whether the app is drawing', () {
    GlobalLayout parse(Object? app) => GlobalLayout.fromJson(
        const [], {'rects': const [], 'dpr': 1, 'physicalWidth': 8, 'physicalHeight': 8, 'app': app});
    expect(parse({'lifecycle': 'hidden', 'frames': false, 'platform': 'web'}).app,
        (lifecycle: 'hidden', frames: false, platform: 'web'));
    expect(parse(null).app, isNull);
  });
}
