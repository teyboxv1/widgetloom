import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/source/line_info.dart';
import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:dart_style/dart_style.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

import 'support/golden_case.dart';
import 'support/scratch_package.dart';

/// UX-015: running `dart format` after a visual edit changes nothing inside
/// the code the edit wrote, and what the user left unformatted stays as it is
/// (the edited range is defined in lib/src/format/edited_code.dart).
///
/// Every golden case runs again on its input laid out in other ways.
void main() {
  final engine = TransformEngine(validateSemantics: false);
  final pkg = scratchPackage('formatting');
  tearDownAll(() async {
    await engine.dispose();
    removeScratchPackage(pkg);
  });

  final cases = [
    for (final c in GoldenCase.all())
      if (!c.refused && !c.name.startsWith('07a')) c, // 07a has a syntax error: nothing can format it
  ];
  final layouts = <String, String Function(String)>{
    'formatted': format,
    // Like examples/brew_app: right indentation, lines far over 80 columns.
    'long lines': (s) => format(s, width: 220),
    'four spaces': (s) => format(s).replaceAllMapped(RegExp('^ +', multiLine: true), (m) => m[0]! * 2),
    'CRLF, long lines': (s) => format(s, width: 220).replaceAll('\n', '\r\n'),
  };

  final formattedResults = <String, String>{};
  for (final MapEntry(key: layout, value: lay) in layouts.entries) {
    group(layout, () {
      for (final c in cases) {
        test(c.name, () async {
          final before = lay(c.input);
          final input = tokensOf(c.input), laidOut = tokensOf(before);
          expect(laidOut.length, input.length);
          int locate(int offset) => laidOut[input.indexWhere((t) => t.offset == offset)].offset;

          final request = c.request(content: before, locate: locate);
          final r = await engine.compute(request);
          expect(r.ok, isTrue, reason: r.error?.message);
          final after = r.newContent!;
          expect(applyEdits(after, reverseEdits(before, r.edits)), before, reason: 'undo');
          if (layout.startsWith('CRLF')) expect(RegExp(r'(?<!\r)\n').hasMatch(after), isFalse, reason: 'CRLF stays CRLF');

          final op = request.operation;
          final values = r.edits.every((e) => e.length > 0 && e.replacement.trim().isNotEmpty) && !isStructural(op) && op is! ReorderChild;
          if (layout == 'formatted' && !values) {
            expect(after, format(after), reason: 'formatted code stays formatted');
            formattedResults[c.name] = after;
          }
          if (values) expect(r.edits.every((e) => !e.replacement.contains('\n')), isTrue, reason: 'a value never rewraps its line');

          checkWritten(before, r, op);
          checkUntouched(before, r, request);
          if (c.expect['selectAfterFind'] case final String find) {
            final s = r.selectAfter!;
            final line = after.split('\n')[s.line - 1].substring(s.column - 1);
            expect(line, startsWith(RegExp(r'[\w.<>]+').stringMatch(find.replaceFirst('const ', ''))!), reason: 'selectAfter points at the widget');
          }
        });
      }
    });
  }

  test('the installed `dart format` agrees', () async {
    expect(formattedResults.length, greaterThan(100));
    formattedResults.forEach((name, text) => File(p.join(pkg.path, 'lib', 'c$name.dart')).writeAsStringSync(text));
    final r = await Process.run(Platform.resolvedExecutable, ['format', '--output=none', '--set-exit-if-changed', p.join(pkg.path, 'lib')]);
    expect(r.exitCode, 0, reason: '${r.stdout}${r.stderr}');
  });
}

bool isStructural(VisualOperation op) => op is WrapWidget || op is UnwrapWidget || op is InsertWidget || op is DeleteWidget || op is MoveWidget || op is SeveralWidgets || op is ComponentOperation ||
    op is AddPreviewVariant || op is AddPreviewToggle;

/// [s] as `dart format` writes it in the fixture package (Dart 3.12).
String format(String s, {int width = 80, String language = '3.12'}) {
  final version = '// @dart=$language\n\n';
  final formatter = DartFormatter(languageVersion: DartFormatter.latestLanguageVersion, pageWidth: width, lineEnding: '\n');
  return formatter.format('$version$s').substring(version.length);
}

/// Tokens and comments, without the commas `dart format` adds and removes.
List<Token> tokensOf(String s) {
  final out = <Token>[];
  void add(Token t) {
    if (t.length > 0 && t.type != TokenType.COMMA && t.type != TokenType.SEMICOLON) out.add(t);
  }

  for (Token? t = parseString(content: s, throwIfDiagnostics: false).unit.beginToken; t != null; t = t.next) {
    for (Token? c = t.precedingComments; c != null; c = c.next) {
      add(c);
    }
    if (t.type == TokenType.EOF) break;
    add(t);
  }
  return out;
}

String gapBefore(String s, List<Token> tokens, int i) =>
    s.substring(i == 0 ? 0 : tokens[i - 1].end, tokens[i].offset).replaceAll('\r', '');

int indentOf(String s, int offset) {
  final start = s.lastIndexOf('\n', offset == 0 ? 0 : offset - 1) + 1;
  return s.substring(start).length - s.substring(start).trimLeft().length;
}

/// [gap] when its line is moved left by [by] columns.
String outdent(String gap, int by) {
  final line = gap.lastIndexOf('\n') + 1;
  return line == 0 || by <= 0 ? gap : gap.substring(0, line) + gap.substring((line + by).clamp(0, gap.length));
}

/// `dart format` leaves the new code alone, but for moving it sideways as a
/// whole when the code around it is not indented as it would be.
void checkWritten(String before, TransformResult r, VisualOperation op) {
  if (!isStructural(op) && r.expanded == null) return;
  final after = r.newContent!;
  final formatted = format(after);
  final a = tokensOf(after), f = tokensOf(formatted);
  expect(a.length, f.length);
  final ranges = <(int, int)>[];
  var shift = 0;
  for (final e in r.edits) {
    ranges.add((e.offset + shift, e.offset + shift + e.replacement.length));
    shift += e.replacement.length - e.length;
  }
  // Wrapping and unwrapping restructure all of the widget.
  if (op is WrapWidget || op is WrapWidgets || op is UnwrapWidget || r.expanded != null) {
    final s = r.selectAfter!;
    final lines = after.split('\n');
    final at = lines.take(s.line - 1).fold(0, (n, l) => n + l.length + 1) + s.column - 1;
    AstNode? node = parseString(content: after, throwIfDiagnostics: false).unit.nodeCovering(offset: at, length: 1);
    while (node != null && node is! MethodInvocation && node is! InstanceCreationExpression) {
      node = node.parent;
    }
    if (node == null) return; // a variable is left
    ranges
      ..clear()
      ..add((node.offset, node.end));
  }
  for (final (start, end) in ranges) {
    final inside = [for (var i = 0; i < a.length; i++) if (a[i].offset >= start && a[i].end <= end) i];
    if (inside.length < 2) continue;
    final sideways = indentOf(after, a[inside.first].offset) - indentOf(formatted, f[inside.first].offset);
    for (final i in inside.skip(1)) {
      final (got, want) = (gapBefore(after, a, i), gapBefore(formatted, f, i));
      expect(sideways >= 0 ? outdent(got, sideways) : got, sideways >= 0 ? want : outdent(want, -sideways),
          reason: 'before `${a[i].lexeme}` in\n$after');
    }
  }
}

/// Outside what the edit wrote, only white space that was as `dart format`
/// writes it may change.
void checkUntouched(String before, TransformResult r, TransformRequest request) {
  final formatted = format(before);
  final b = tokensOf(before), f = tokensOf(formatted);
  final op = request.operation;
  var (from, to) = (-1, -1);
  if (op is WrapWidget || op is WrapWidgets || op is UnwrapWidget || r.expanded != null) {
    AstNode? node = parseString(content: before, throwIfDiagnostics: false).unit.nodeCovering(offset: request.offset!, length: 1);
    while (node != null && node is! MethodInvocation && node is! InstanceCreationExpression) {
      node = node.parent;
    }
    (from, to) = (node!.offset, node.end);
    if (op is WrapWidgets) {
      // From the first to the last of them: the entries of the list they are in.
      final entries = node.thisOrAncestorOfType<ListLiteral>()!.elements;
      final lines = LineInfo.fromContent(before);
      for (final (:line, :column) in op.siblings) {
        final at = lines.getOffsetOfLine(line - 1) + column - 1;
        final entry = entries.firstWhere((e) => e.offset <= at && at < e.end);
        if (entry.offset < from) from = entry.offset;
        if (entry.end > to) to = entry.end;
      }
    }
  }
  for (final e in r.edits) {
    final old = before.substring(e.offset, e.end);
    if (old.isEmpty || old.replaceAll(RegExp(r'[\s,]'), '').isNotEmpty) continue;
    if (e.replacement.replaceAll(RegExp(r'[\s,]'), '').isNotEmpty) continue;
    if (e.offset >= from && e.end <= to) continue;
    final i = b.indexWhere((t) => t.offset >= e.end);
    if (i <= 0) continue;
    final sideways = indentOf(before, b[i - 1].offset) - indentOf(formatted, f[i - 1].offset);
    expect(outdent(gapBefore(before, b, i), sideways).trim(), gapBefore(formatted, f, i).trim());
    expect('\n'.allMatches(gapBefore(before, b, i)).length, '\n'.allMatches(gapBefore(formatted, f, i)).length,
        reason: 'the edit changed unformatted code before `${b[i].lexeme}`:\n${r.diff}');
  }
}
