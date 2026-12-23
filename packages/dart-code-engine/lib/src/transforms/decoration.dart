import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'corner_radius.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'structure.dart';

/// BoxDecoration properties beyond colour and radius: border, shadow, and the
/// clip that a decoration allows (Phase 7 S2).

/// Sets (or, with [text] null, removes) the BoxDecoration argument [name] of a
/// Container or DecoratedBox. [check] may refuse the existing value.
List<SourceEdit> setDecorationArgument(
  InstanceCreationExpression widget,
  String widgetName,
  String name,
  String? text,
  EditContext ctx, {
  void Function(Expression existing)? check,
}) {
  switch (radiusSpot(widget, widgetName, ctx)) {
    case RadiusRefused(:final reason):
      throw EngineException(ErrorCode.nonLiteralValue, reason.replaceAll('radius', name));
    case NoDecoration(:final container, :final color):
      if (text == null) return const [];
      final arg = '$name: $text';
      if (color == null) {
        return [insertNamedArgument(container.argumentList, 'decoration: BoxDecoration($arg)', ctx)];
      }
      final colorText = ctx.textOf(color.argumentExpression);
      return [SourceEdit(color.offset, color.length, 'decoration: BoxDecoration(color: $colorText, $arg)')];
    case RadiusArgument(:final list, :final owner):
      if (owner.constructorName.type.name.lexeme != 'BoxDecoration') {
        throw EngineException(ErrorCode.unsupportedOperation, 'This $widgetName has no box to draw a $name on. Wrap it in a Container and set it there.');
      }
      final existing = findNamedArgument(list, name);
      if (existing == null) {
        if (text == null) return const [];
        return [insertNamedArgument(list, '$name: $text', ctx)];
      }
      check?.call(existing.argumentExpression);
      if (text == null) return [removeArgument(existing, ctx)];
      final e = existing.argumentExpression;
      if (ctx.textOf(e) == text) return const [];
      return [SourceEdit(e.offset, e.length, text)];
  }
}

/// `border: Border.all(color: ..., width: ...)`. Only a `Border.all` literal is
/// replaced; borders with separate sides are refused.
List<SourceEdit> setBorder(InstanceCreationExpression widget, String widgetName, SetBorder op, EditContext ctx) {
  final text = op.width == 0 ? null : 'Border.all(color: ${op.colorLiteral}, width: ${formatNumber(op.width)})';
  return setDecorationArgument(widget, widgetName, 'border', text, ctx, check: (e) {
    final ok = (e is InstanceCreationExpression && e.constructorName.type.name.lexeme == 'Border' && e.constructorName.name?.name == 'all') ||
        (e is MethodInvocation && e.target is SimpleIdentifier && (e.target as SimpleIdentifier).name == 'Border' && e.methodName.name == 'all');
    if (!ok) {
      throw EngineException(ErrorCode.nonLiteralValue,
          'The sides of this border are set one by one (`${ctx.textOf(e)}`). Change them in the code.');
    }
  });
}

/// `boxShadow: [BoxShadow(...)]`. An existing list must hold at most one
/// BoxShadow literal.
List<SourceEdit> setShadow(InstanceCreationExpression widget, String widgetName, SetShadow op, EditContext ctx) {
  final v = op.value;
  String? text;
  if (v != null) {
    final parts = [
      'color: ${v.colorLiteral}',
      if (v.blur != 0) 'blurRadius: ${formatNumber(v.blur)}',
      if (v.spread != 0) 'spreadRadius: ${formatNumber(v.spread)}',
      if (v.x != 0 || v.y != 0) 'offset: Offset(${formatNumber(v.x)}, ${formatNumber(v.y)})',
    ];
    text = '[BoxShadow(${parts.join(', ')})]';
  }
  return setDecorationArgument(widget, widgetName, 'boxShadow', text, ctx, check: (e) {
    final ok = e is ListLiteral &&
        e.elements.length <= 1 &&
        e.elements.every((x) => x is InstanceCreationExpression && x.constructorName.type.name.lexeme == 'BoxShadow' ||
            x is MethodInvocation && x.methodName.name == 'BoxShadow');
    if (!ok) {
      throw EngineException(ErrorCode.nonLiteralValue,
          'This shadow has several layers or comes from another place (`${ctx.textOf(e)}`). Change it in the code.');
    }
  });
}

/// `clipBehavior:` of a Container (which needs a decoration to clip) or Stack.
List<SourceEdit> setClip(InstanceCreationExpression widget, String widgetName, SetClip op, EditContext ctx) {
  final list = widget.argumentList;
  final existing = findNamedArgument(list, 'clipBehavior');
  final text = 'Clip.${op.value}';
  if (widgetName == 'Container') {
    if (op.value == 'none') return existing == null ? const [] : [removeArgument(existing, ctx)];
    if (findNamedArgument(list, 'decoration') == null) {
      throw const EngineException(ErrorCode.unsupportedOperation,
          'A Container clips only with a decoration. Add a corner radius, border or background first.');
    }
  }
  if (existing == null) return [insertNamedArgument(list, 'clipBehavior: $text', ctx)];
  final e = existing.argumentExpression;
  if (!(e is PrefixedIdentifier && e.prefix.name == 'Clip')) {
    throw EngineException(ErrorCode.nonLiteralValue, 'The clipping comes from `${ctx.textOf(e)}`. Change it in the code.');
  }
  if (e.identifier.name == op.value) return const [];
  return [SourceEdit(e.offset, e.length, text)];
}

/// Kept for symmetry with the other decoration readers.
bool isBoxDecoration(Expression e) => FlutterType.expressionIs(e, {'BoxDecoration'});
