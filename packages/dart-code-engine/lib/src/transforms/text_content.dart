import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import 'edit_context.dart';
import 'flutter_types.dart';

/// The string a `Text(...)` shows: its first positional argument.
Expression? textDataArgument(InstanceCreationExpression text) {
  final positional = positionalArguments(text.argumentList);
  return positional.isEmpty ? null : positional.first;
}

/// The buttons whose label is a widget of its own: `child:`, or `label:` in
/// the forms with an icon.
const buttonTypes = {'ElevatedButton', 'TextButton', 'OutlinedButton', 'FilledButton'};

/// The `Text(...)` that is the label of [button], or why its words can't be
/// changed from the button. [from] is the code the reason is about.
({InstanceCreationExpression? text, Expression? from, String? refusal}) buttonLabel(InstanceCreationExpression button, String name, EditContext ctx) {
  final e = (findNamedArgument(button.argumentList, 'label') ?? findNamedArgument(button.argumentList, 'child'))?.argumentExpression;
  if (e == null || e is NullLiteral) return (text: null, from: null, refusal: 'This $name has no label. Add one in the code.');
  if (e is! InstanceCreationExpression) {
    return (text: null, from: e, refusal: 'The label comes from `${ctx.textOf(e)}`. Change it there.');
  }
  final type = e.constructorName.type.name.lexeme;
  if (!FlutterType.expressionIs(e, {'Text'})) {
    return (text: null, from: e, refusal: 'The label of this $name is a $type, not a plain text. Select the text inside it to change the words.');
  }
  if (e.constructorName.name case final named?) {
    return (text: null, from: e, refusal: 'The label is made in a special way (`Text.${named.name}`). Change it in the code.');
  }
  return (text: e, from: textDataArgument(e), refusal: null);
}

/// Why [e] can't be rewritten as a literal, or null when it is a plain
/// single string literal.
String? textLiteralRefusal(Expression? e, EditContext ctx) {
  if (e == null) return 'This Text has no words written in it. Add them in the code.';
  if (e is SimpleStringLiteral) return null;
  final shown = ctx.textOf(e);
  if (e is StringInterpolation) {
    return 'The text `$shown` mixes in values (\${...}), so it can\'t be typed over here. Change it in the code.';
  }
  if (e is AdjacentStrings) {
    return 'The text is several strings written next to each other. Join them in the code, then try again.';
  }
  return 'The text comes from `$shown`. Change it there, for example in your data or translation file.';
}

/// Replaces the literal string of a `Text(...)` with [value], keeping the
/// literal's quote style.
List<SourceEdit> setTextContent(InstanceCreationExpression text, String value, EditContext ctx) {
  final e = textDataArgument(text);
  final refusal = textLiteralRefusal(e, ctx);
  if (refusal != null) throw EngineException(ErrorCode.nonLiteralValue, refusal);
  final literal = e! as SimpleStringLiteral;
  if (literal.value == value) return const [];
  return [SourceEdit(literal.offset, literal.length, dartStringLiteral(value, like: literal))];
}

/// A Dart string literal for [value]. It keeps the quote character of [like]
/// (single by default) and its triple quoting. A raw literal becomes a normal
/// one only when [value] needs an escape.
String dartStringLiteral(String value, {SimpleStringLiteral? like}) {
  final quote = like == null ? "'" : _quoteOf(like);
  final triple = like?.isMultiline ?? false;
  final raw = like?.isRaw ?? false;
  final delimiter = triple ? quote * 3 : quote;
  if (raw && !_needsEscape(value, quote, triple)) {
    return 'r$delimiter$value$delimiter';
  }
  final b = StringBuffer();
  for (final rune in value.runes) {
    final c = String.fromCharCode(rune);
    switch (c) {
      case r'\':
        b.write(r'\\');
      case r'$':
        b.write(r'\$');
      case '\n':
        b.write(triple ? '\n' : r'\n');
      case '\r':
        b.write(r'\r');
      case '\t':
        b.write(r'\t');
      default:
        if (c == quote) {
          b.write('\\$c');
        } else if (rune < 0x20) {
          b.write('\\u{${rune.toRadixString(16)}}');
        } else {
          b.write(c);
        }
    }
  }
  return '$delimiter$b$delimiter';
}


String _quoteOf(SimpleStringLiteral like) {
  final lexeme = like.literal.lexeme;
  final start = like.isRaw ? 1 : 0;
  return lexeme[start];
}

bool _needsEscape(String value, String quote, bool triple) {
  if (value.contains(quote)) return true;
  if (!triple && (value.contains('\n') || value.contains('\r'))) return true;
  return value.runes.any((r) => r < 0x20 && r != 0x0a);
}
