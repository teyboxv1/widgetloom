import 'dart:math' as math;

import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/source/line_info.dart';

import '../diff/source_edit.dart';
import '../errors.dart';

/// Source text helpers shared by all transforms.
class EditContext {
  EditContext(this.content, {this.path})
      : eol = content.contains('\r\n') ? '\r\n' : '\n';

  final String content;

  /// The edited file, when known (tokens need the package root).
  final String? path;

  /// The file's line ending, reused for inserted lines.
  final String eol;

  late final LineInfo lineInfo = LineInfo.fromContent(content);

  String textOf(AstNode node) => content.substring(node.offset, node.end);

  /// Whitespace before [offset] on its line, or null if [offset] is not the
  /// first non-blank character of its line.
  String? lineIndentAt(int offset) {
    var i = offset;
    while (i > 0 && content[i - 1] != '\n') {
      final c = content[i - 1];
      if (c != ' ' && c != '\t') return null;
      i--;
    }
    return content.substring(i, offset);
  }
}

NamedArgument? findNamedArgument(ArgumentList list, String name) {
  for (final arg in list.arguments) {
    if (arg is NamedArgument && arg.name.lexeme == name) return arg;
  }
  return null;
}

List<Expression> positionalArguments(ArgumentList list) =>
    [for (final arg in list.arguments) if (arg is Expression) arg];

/// Formats [value] like the literal it replaces (`12.0` stays a double
/// literal, `12` stays an int literal when possible).
String formatNumber(double value, {String? like}) {
  if (value == double.infinity) return 'double.infinity';
  final isInt = value == value.roundToDouble() && value.abs() < 1e15;
  if (isInt) {
    final i = value.toInt().toString();
    return (like != null && like.contains('.')) ? '$i.0' : i;
  }
  return value.toString();
}

/// `double.infinity`: a size that fills the available space.
bool isDoubleInfinity(Expression e) =>
    (e is PrefixedIdentifier && e.prefix.name == 'double' && e.identifier.name == 'infinity') ||
    (e is PropertyAccess && e.target is SimpleIdentifier && (e.target as SimpleIdentifier).name == 'double' && e.propertyName.name == 'infinity');

/// Reads a non-negative numeric literal, or throws [ErrorCode.nonLiteralValue].
double readNumber(Expression e, EditContext ctx, String what) {
  if (e is IntegerLiteral && e.value != null) return e.value!.toDouble();
  if (e is DoubleLiteral) return e.value;
  throw EngineException(
    ErrorCode.nonLiteralValue,
    'The $what comes from `${ctx.textOf(e)}`. Change it in the code.',
  );
}

/// Replaces a numeric literal only if its value changes.
SourceEdit? replaceNumber(Expression literal, double value, EditContext ctx) {
  final text = ctx.textOf(literal);
  final current = readNumber(literal, ctx, 'value');
  if (current == value) return null;
  return SourceEdit(
    literal.offset,
    literal.length,
    formatNumber(value, like: text),
  );
}

/// Names whose argument is conventionally last in a widget constructor.
const _trailingArgs = {'child', 'children', 'builder', 'itemBuilder'};

/// Inserts `[argText]` (e.g. `height: 48`) into [list], before `child:` /
/// `children:` if present, otherwise at the end, following the list's
/// existing layout (one-argument-per-line with trailing comma, or inline).
SourceEdit insertNamedArgument(
    ArgumentList list, String argText, EditContext ctx) {
  final args = list.arguments;
  if (args.isEmpty) {
    return SourceEdit(list.leftParenthesis.end, 0, argText);
  }

  Argument? anchor;
  for (final arg in args) {
    if (arg is NamedArgument && _trailingArgs.contains(arg.name.lexeme)) {
      anchor = arg;
      break;
    }
  }

  if (anchor != null) {
    final start = entryStart(anchor, ctx);
    final indent = ctx.lineIndentAt(start);
    if (indent != null) {
      return SourceEdit(start, 0, '$argText,${ctx.eol}$indent');
    }
    return SourceEdit(start, 0, '$argText, ');
  }

  final last = args.last;
  final indent = ctx.lineIndentAt(entryStart(last, ctx));
  final tail = entryTail(last, ctx);
  if (tail.hasComment) {
    // A comment at the end of the last argument's line stays with it.
    final kept = ctx.content.substring(tail.start, tail.end);
    return SourceEdit(last.end, tail.end - last.end, ',$kept${ctx.eol}${indent ?? ''}$argText${tail.hasComma ? ',' : ''}');
  }
  if (tail.hasComma) {
    if (indent != null) {
      return SourceEdit(tail.start, 0, '${ctx.eol}$indent$argText,');
    }
    return SourceEdit(tail.start, 0, ' $argText,');
  }
  return SourceEdit(last.end, 0, ', $argText');
}

/// `const ` if a newly inserted constant expression needs the keyword to stay
/// lint-clean (i.e. it isn't already inside a constant context).
String constPrefixFor(AstNode host) {
  if (host is InstanceCreationExpression && host.isConst) return '';
  if (host is Expression && host.inConstantContext) return '';
  return 'const ';
}

/// What follows an entry on its line: its comma, and a comment that ends the
/// line (`a, // note`), which belongs to the entry. A comment with more code
/// after it is nobody's and stays put.
class EntryTail {
  const EntryTail(this.start, this.end, {required this.hasComma, required this.endsLine});

  /// After the comma, or after the entry when it has none.
  final int start;

  /// After the comment; [start] when there is none.
  final int end;
  final bool hasComma;

  /// Nothing but whitespace is left on the line after [end].
  final bool endsLine;

  bool get hasComment => end > start;
}

EntryTail entryTail(AstNode entry, EditContext ctx) {
  final content = ctx.content;
  var next = entry.endToken.next!;
  final hasComma = next.type == TokenType.COMMA;
  final start = hasComma ? next.end : entry.end;
  if (hasComma) next = next.next!;
  final newline = content.indexOf('\n', start);
  final lineEnd = newline < 0 ? content.length : newline;
  var end = start;
  for (Token? c = next.precedingComments; c != null && c.end <= lineEnd; c = c.next) {
    end = c.end;
  }
  if (content.substring(end, lineEnd).trim().isEmpty) return EntryTail(start, end, hasComma: hasComma, endsLine: true);
  return EntryTail(start, start, hasComma: hasComma, endsLine: false);
}

/// Start of [entry] including comments on their own lines above it. A comment
/// that follows code on the same line (`a, // note`) stays with that code.
int entryStart(AstNode entry, EditContext ctx) {
  for (Token? c = entry.beginToken.precedingComments; c != null; c = c.next) {
    final lineStart = ctx.content.lastIndexOf('\n', math.max(0, c.offset - 1)) + 1;
    if (ctx.content.substring(lineStart, c.offset).trim().isEmpty) return c.offset;
  }
  return entry.offset;
}

/// The comments on their own lines above [entry], without the white space
/// after them; empty when there are none.
String ownLineComments(AstNode entry, EditContext ctx) =>
    ctx.content.substring(entryStart(entry, ctx), entry.offset).trimRight();
