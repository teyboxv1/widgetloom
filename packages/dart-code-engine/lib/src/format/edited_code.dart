import 'package:analyzer/dart/analysis/formatter_options.dart' as analyzer;
import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/element/element.dart' show LibraryLanguageVersion;
import 'package:dart_style/dart_style.dart';

import '../diff/source_edit.dart';

/// Lays out the code an edit writes the way `dart format` does (`dart_style`),
/// and nothing else.
///
/// Running `dart format` after a visual edit must change nothing inside the
/// **edited range**; outside it every byte is the user's. Only white space and
/// the commas `dart format` adds or removes are ever changed.
///
/// The edited range of an edit is
///
/// 1. the code it **wrote**:
///    - insert: the new widget, not the list around it;
///    - wrap, and unwrap: the wrapper with everything in it, or what is left of
///      it. The widget inside changes depth, so all its lines change anyway;
///    - move: the widget at its new place, with its comments;
///    - create component: the new class, the call that replaces the widget,
///      and the preview it writes;
///    - add parameter: the parameter, the field, and each call's new argument;
///    - add preview variant: the new `@Preview` functions;
/// 2. the code around that which **was already formatted**: the largest
///    expression, statement or declaration around the edit that `dart format`
///    would not have changed before it, and that starts at the same place in
///    its line. So a list that no longer fits on its
///    line is split, and formatted code stays formatted. A file, list or
///    neighbour that was not formatted is left as it is.
///
/// Two kinds of edit are smaller on purpose:
///    - a property edit that replaces a value changes that value only, even
///      when its line gets too long: dragging a number must not rewrap lines.
///      One that adds or removes an argument has only part 2: a formatted call
///      stays formatted, and in any other the argument goes on the line where
///      the call puts it;
///    - reorder moves the entry's text as it is, to the same depth. If the list
///      was formatted, it still is.
///
/// White space at the start of the range belongs to the code around it. When
/// that code is not indented the way `dart format` would, the range is laid
/// out for the depth it will have and shifted as a whole to where it stands.
class CodeStyle {
  CodeStyle({required this.language, this.pageWidth, this.preserveTrailingCommas = false});

  /// The language version and `formatter:` options that apply to [unit].
  factory CodeStyle.of(ResolvedUnitResult unit) {
    final options = unit.analysisOptions.formatterOptions;
    return CodeStyle(
      // A `// @dart=` comment in the file is read by the formatter itself.
      language: unit.libraryElement.languageVersion,
      pageWidth: options.pageWidth,
      preserveTrailingCommas: options.trailingCommas == analyzer.TrailingCommas.preserve,
    );
  }

  final LibraryLanguageVersion language;
  final int? pageWidth;
  final bool preserveTrailingCommas;

  String get _key => '${language.package}/$pageWidth/$preserveTrailingCommas';
}

/// Which edits lay code out; see [CodeStyle].
enum EditScope {
  /// Wrap, unwrap, insert, move, delete, component operations, new previews.
  structure,

  /// Property and preview argument edits.
  property,

  /// Reorder: the text is moved, not written.
  verbatim,
}

/// An edit after formatting. [edits] are offsets into the original text.
class FormattedEdit {
  FormattedEdit(this.edits, this.content, this._moved);

  final List<SourceEdit> edits;
  final String content;
  final Map<int, int> _moved;

  /// Where the token at [offset] of the unformatted result is now.
  int map(int offset) => _moved[offset] ?? offset;
}

/// Formats edits; keeps the last few formatted texts, because the next edit
/// usually starts from the text the last one left.
class EditFormatter {
  final _formatted = <String, String>{};

  /// [edits] of [original] with their code laid out as [CodeStyle] describes.
  /// Returns them unchanged when the file can't be formatted (a syntax error
  /// elsewhere in it, for example): formatting never fails an edit.
  FormattedEdit format(String original, List<SourceEdit> edits, CompilationUnit unit, CodeStyle style, EditScope scope) {
    final raw = applyEdits(original, edits);
    final asWritten = FormattedEdit(edits, raw, const {});
    final writesCode = switch (scope) {
      EditScope.verbatim => false,
      EditScope.structure => edits.isNotEmpty,
      EditScope.property => edits.any(_addsOrRemoves),
    };
    if (!writesCode) return asWritten;
    try {
      return _format(original, edits, raw, unit, style, scope) ?? asWritten;
    } on FormatterException {
      return asWritten;
    } on UnexpectedOutputException {
      return asWritten;
    }
  }

  /// [text] of a new file, formatted; as it is when that fails.
  String formatFile(String text, CodeStyle style) {
    try {
      final eol = text.contains('\r\n') ? '\r\n' : '\n';
      return _run(text, style).replaceAll('\n', eol);
    } on FormatterException {
      return text;
    } on UnexpectedOutputException {
      return text;
    }
  }

  FormattedEdit? _format(
      String original, List<SourceEdit> edits, String raw, CompilationUnit unit, CodeStyle style, EditScope scope) {
    final target = _Code(_run(raw, style));
    final now = _Code(raw);
    if (!now.matches(target)) return null;
    final before = _Code(original);
    final beforeFormatted = _Code(_run(original, style));
    final comparable = before.matches(beforeFormatted);

    final regions = <({int first, int last})>[];
    void add(int start, int end) {
      final r = now.unitsWithin(start, end);
      if (r != null) regions.add(r);
    }

    var shift = 0;
    for (final span in _spans(original, edits)) {
      final start = span.start + shift;
      if (scope == EditScope.structure) add(start, span.end + shift + span.growth);
      if (comparable && (scope == EditScope.structure || span.addsOrRemoves)) {
        final around = _formattedAround(unit, span.start, span.end, before, beforeFormatted);
        // Its first and last characters are outside every edit in it, but other edits may be in it too.
        if (around != null) {
          var from = 0, to = 0;
          for (final e in edits) {
            if (e.end <= around.offset) from += e.replacement.length - e.length;
            if (e.offset < around.end) to += e.replacement.length - e.length;
          }
          add(around.offset + from, around.end + to);
        }
      }
      shift += span.growth;
    }
    if (regions.isEmpty) return null;

    final eol = raw.contains('\r\n') ? '\r\n' : '\n';
    final (layout, moved) = _layOut(now, target, _merge(regions), eol);
    final all = composeEdits(original, edits, layout);
    return FormattedEdit(all, applyEdits(raw, layout), moved);
  }

  /// [text] formatted, with `\n` line endings.
  String _run(String text, CodeStyle style) {
    final key = '${style._key}\n$text';
    final known = _formatted.remove(key);
    final result = known ??
        DartFormatter(
          languageVersion: style.language.package,
          pageWidth: style.pageWidth,
          lineEnding: '\n',
          trailingCommas: style.preserveTrailingCommas ? TrailingCommas.preserve : TrailingCommas.automate,
        ).format(text);
    _formatted[key] = result;
    if (_formatted.length > 6) _formatted.remove(_formatted.keys.first);
    return result;
  }
}

/// True for an edit that is not just another value in the same place.
bool _addsOrRemoves(SourceEdit e) => e.length == 0 || e.replacement.trim().isEmpty;

typedef _Span = ({int start, int end, int growth, bool addsOrRemoves});

/// The ranges of [original] that [edits] change. An edit that opens a bracket
/// belongs together with the one that closes it: `Padding(child: ` and `)` are
/// one change, around the code between them.
Iterable<_Span> _spans(String original, List<SourceEdit> edits) sync* {
  final sorted = [...edits]..sort((a, b) => a.offset.compareTo(b.offset));
  _Span? open;
  var depth = 0;
  for (final e in sorted) {
    depth += _openBrackets(e.replacement) - _openBrackets(original.substring(e.offset, e.end));
    final growth = e.replacement.length - e.length;
    open = (
      start: open?.start ?? e.offset,
      end: e.end,
      growth: (open?.growth ?? 0) + growth,
      addsOrRemoves: (open?.addsOrRemoves ?? false) || _addsOrRemoves(e),
    );
    if (depth == 0) {
      yield open;
      open = null;
    }
  }
  if (open != null) yield open;
}

/// Opening minus closing brackets in a piece of code, not counting those in
/// strings and comments.
int _openBrackets(String code) {
  var depth = 0;
  Token? token = parseString(content: code, throwIfDiagnostics: false).unit.beginToken;
  while (token != null && token.type != TokenType.EOF) {
    if (token.length > 0) {
      switch (token.lexeme) {
        case '(' || '[' || '{' || r'${':
          depth++;
        case ')' || ']' || '}':
          depth--;
      }
    }
    token = token.next;
  }
  return depth;
}

/// The largest node of [unit] around `start..end` that was formatted already
/// and starts where `dart format` starts it. One in the middle of a line that
/// `dart format` would break first is no use: splitting it there would leave
/// half of it hanging off that line.
AstNode? _formattedAround(CompilationUnit unit, int start, int end, _Code code, _Code formatted) {
  AstNode? found;
  var node = unit.nodeCovering(offset: start, length: end - start);
  for (; node != null && node is! CompilationUnit; node = node.parent) {
    if (node.offset >= start || node.end <= end) continue;
    if (!_isFormatted(node, code, formatted)) break;
    final first = code.unitsWithin(node.offset, node.end)!.first;
    if (code.lineBefore(first) == formatted.lineBefore(first)) found = node;
  }
  return found;
}

/// True when formatting changes nothing in [node], except moving it sideways
/// as a whole.
bool _isFormatted(AstNode node, _Code code, _Code formatted) {
  final range = code.unitsWithin(node.offset, node.end);
  if (range == null) return true;
  final here = code.indentAt(range.first);
  final there = formatted.indentAt(range.first);
  for (var i = range.first + 1; i <= range.last; i++) {
    if (_plain(code.units[i].text) != formatted.units[i].text) return false;
    final gap = _plain(code.gap(i));
    if (gap != _shifted(formatted.gap(i), there.length, here)) return false;
  }
  return true;
}

String _plain(String s) => s.replaceAll('\r', '');

/// [gap] with its last line's indentation moved from [from] columns to [to].
String _shifted(String gap, int from, String to) {
  final line = gap.lastIndexOf('\n') + 1;
  if (line == 0) return gap;
  final deeper = gap.length - line - from;
  return gap.substring(0, line) +
      (deeper >= 0 ? to + ' ' * deeper : to.substring(0, to.length + deeper < 0 ? 0 : to.length + deeper));
}

List<({int first, int last})> _merge(List<({int first, int last})> regions) {
  regions.sort((a, b) => a.first.compareTo(b.first));
  final out = <({int first, int last})>[];
  for (final r in regions) {
    if (out.isNotEmpty && r.first <= out.last.last) {
      final o = out.removeLast();
      out.add((first: o.first, last: r.last > o.last ? r.last : o.last));
    } else {
      out.add(r);
    }
  }
  return out;
}

/// The edits that give each of [regions] of [code] the layout of [target],
/// and where every token starts afterwards.
(List<SourceEdit>, Map<int, int>) _layOut(_Code code, _Code target, List<({int first, int last})> regions, String eol) {
  final edits = <SourceEdit>[];
  final moved = <int, int>{};
  var shift = 0;
  var line = ''; // the result's current line so far
  void write(String s) {
    final newline = s.lastIndexOf('\n');
    line = newline < 0 ? line + s : s.substring(newline + 1);
  }

  var region = 0;
  String? indent; // of the line the current region starts on
  var from = 0;
  for (var i = 0; i < code.units.length; i++) {
    final unit = code.units[i];
    var gap = code.gap(i);
    var text = unit.text;
    if (region < regions.length && i > regions[region].last) {
      region++;
      indent = null;
    }
    final r = region < regions.length ? regions[region] : null;
    if (r != null && i > r.first && i <= r.last) {
      if (indent == null) {
        indent = _leadingSpace(line);
        from = target.indentAt(r.first).length;
      }
      final laidOut = _shifted(target.gap(i), from, indent);
      if (laidOut != _plain(gap)) {
        final replacement = laidOut.replaceAll('\n', eol);
        edits.add(SourceEdit(unit.start - gap.length, gap.length, replacement));
        shift += replacement.length - gap.length;
        gap = replacement;
      }
      final comment = target.units[i].text;
      if (unit.isComment && !comment.contains('\n') && comment != text) {
        edits.add(SourceEdit(unit.start, text.length, comment));
        moved[unit.start] = unit.start + shift;
        shift += comment.length - text.length;
        text = comment;
      }
    }
    moved.putIfAbsent(unit.start, () => unit.start + shift);
    write(gap);
    write(text);
  }
  return (edits, moved);
}

String _leadingSpace(String line) => line.substring(0, line.length - line.trimLeft().length);

typedef _Unit = ({int start, String text, bool isComment});

/// A text as its tokens and comments, and what is between them. Commas and
/// semicolons count as "between", because `dart format` adds and removes
/// trailing ones.
class _Code {
  _Code(this.text) {
    void add(Token t, {bool isComment = false}) {
      if (t.length == 0 || t.type == TokenType.COMMA || t.type == TokenType.SEMICOLON) return;
      units.add((start: t.offset, text: t.lexeme, isComment: isComment));
    }

    Token? token = parseString(content: text, throwIfDiagnostics: false).unit.beginToken;
    while (token != null) {
      for (Token? c = token.precedingComments; c != null; c = c.next) {
        add(c, isComment: true);
      }
      if (token.type == TokenType.EOF) break;
      add(token);
      token = token.next;
    }
  }

  final String text;
  final units = <_Unit>[];

  /// What is between the unit before [i] and unit [i].
  String gap(int i) => text.substring(i == 0 ? 0 : units[i - 1].start + units[i - 1].text.length, units[i].start);

  /// Same tokens in the same order; only then can one be laid out like the other.
  bool matches(_Code other) {
    if (units.length != other.units.length) return false;
    final space = RegExp(r'\s+');
    for (var i = 0; i < units.length; i++) {
      final a = units[i], b = other.units[i];
      if (a.text == b.text) continue;
      if (a.isComment != b.isComment) return false;
      if (a.isComment ? a.text.replaceAll(space, '') != b.text.replaceAll(space, '') : _plain(a.text) != b.text) return false;
    }
    return true;
  }

  /// The first and last unit in `start..end`; null when there is none.
  ({int first, int last})? unitsWithin(int start, int end) {
    var lo = 0, hi = units.length;
    while (lo < hi) {
      final mid = (lo + hi) >> 1;
      if (units[mid].start < start) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    var last = lo;
    while (last < units.length && units[last].start + units[last].text.length <= end) {
      last++;
    }
    return last > lo ? (first: lo, last: last - 1) : null;
  }

  /// The code before unit [i] on its line, without the indentation.
  String lineBefore(int i) {
    final start = units[i].start;
    return text.substring(start == 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1, start).trimLeft();
  }

  /// White space at the start of the line unit [i] is on.
  String indentAt(int i) {
    final start = text.lastIndexOf('\n', units[i].start == 0 ? 0 : units[i].start - 1) + 1;
    var end = start;
    while (end < text.length && (text[end] == ' ' || text[end] == '\t')) {
      end++;
    }
    return text.substring(start, end);
  }
}
