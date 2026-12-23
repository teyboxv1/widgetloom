import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import 'edit_context.dart';

/// The glyph an `Icon(...)` shows: its first positional argument.
Expression? iconGlyphArgument(InstanceCreationExpression icon) {
  final positional = positionalArguments(icon.argumentList);
  return positional.isEmpty ? null : positional.first;
}

/// The Flutter `Icons` class [e] reads from, when [e] is `Icons.name`.
InterfaceElement? iconsClassOf(Expression? e) {
  if (e is! PrefixedIdentifier) return null;
  final prefix = e.prefix.element;
  if (prefix is! InterfaceElement) return null;
  if (prefix.name != 'Icons') return null;
  if (!prefix.library.uri.toString().startsWith('package:flutter/')) return null;
  return prefix;
}

/// Why [e] can't be swapped for another `Icons.*` glyph, or null.
String? iconGlyphRefusal(Expression? e, EditContext ctx) {
  if (e == null) return 'This Icon does not say which icon to show. Add one in the code.';
  if (iconsClassOf(e) != null) return null;
  return 'The icon comes from `${ctx.textOf(e)}`. Change it in the code.';
}

/// Every static `IconData` constant of [icons], sorted.
List<String> iconConstantNames(InterfaceElement icons) {
  final names = <String>{
    for (final f in icons.fields)
      if (f.isStatic && f.name != null && f.type.getDisplayString() == 'IconData') f.name!,
  };
  return names.toList()..sort();
}

final _identifier = RegExp(r'^[a-z_][a-zA-Z0-9_]*$');

/// Replaces `Icons.old` with `Icons.[name]` in an `Icon(...)`.
List<SourceEdit> setIconGlyph(InstanceCreationExpression icon, String name, EditContext ctx) {
  final e = iconGlyphArgument(icon);
  final refusal = iconGlyphRefusal(e, ctx);
  if (refusal != null) throw EngineException(ErrorCode.nonLiteralValue, refusal);
  final glyph = e! as PrefixedIdentifier;
  final icons = iconsClassOf(glyph)!;
  if (!_identifier.hasMatch(name) || icons.getField(name) == null || !icons.getField(name)!.isStatic) {
    throw EngineException(ErrorCode.invalidOperation, 'Flutter has no icon called `$name`. Pick one from the list.');
  }
  if (glyph.identifier.name == name) return const [];
  return [SourceEdit(glyph.identifier.offset, glyph.identifier.length, name)];
}
