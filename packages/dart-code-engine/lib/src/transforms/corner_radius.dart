import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';

/// Where a widget's corner radius is written.
sealed class RadiusSpot {
  const RadiusSpot();
}

/// `borderRadius:` in an argument list that exists (ClipRRect, or a
/// BoxDecoration literal). [expression] is null when it is not written.
class RadiusArgument extends RadiusSpot {
  const RadiusArgument(this.list, this.owner, this.expression);
  final ArgumentList list;
  final InstanceCreationExpression owner;
  final Expression? expression;
}

/// A Container with no `decoration:`. [color] is its `color:` argument, which
/// moves into the new BoxDecoration (a Container can't have both).
class NoDecoration extends RadiusSpot {
  const NoDecoration(this.container, this.color);
  final InstanceCreationExpression container;
  final NamedArgument? color;
}

/// The radius can't be edited; [reason] says why.
class RadiusRefused extends RadiusSpot {
  const RadiusRefused(this.reason, {this.text});
  final String reason;
  final String? text;
}

bool _isBoxDecorationLiteral(Expression e) =>
    e is InstanceCreationExpression && e.constructorName.name == null && FlutterType.expressionIs(e, {'BoxDecoration'});

/// Finds where [widgetName]'s corner radius lives.
RadiusSpot radiusSpot(InstanceCreationExpression widget, String widgetName, EditContext ctx) {
  final list = widget.argumentList;
  if (widgetName == 'ClipRRect') {
    return RadiusArgument(list, widget, findNamedArgument(list, 'borderRadius')?.argumentExpression);
  }
  final decoration = findNamedArgument(list, 'decoration')?.argumentExpression;
  if (decoration == null) {
    if (widgetName == 'Container') return NoDecoration(widget, findNamedArgument(list, 'color'));
    return const RadiusRefused('This DecoratedBox has no decoration argument.');
  }
  if (!_isBoxDecorationLiteral(decoration)) {
    return RadiusRefused(
      'The decoration is `${ctx.textOf(decoration)}`, not a BoxDecoration(...) literal. Change the radius in code.',
      text: ctx.textOf(decoration),
    );
  }
  final box = decoration as InstanceCreationExpression;
  return RadiusArgument(box.argumentList, box, findNamedArgument(box.argumentList, 'borderRadius')?.argumentExpression);
}

/// The number literal inside `BorderRadius.circular(n)` or
/// `BorderRadius.all(Radius.circular(n))`, or null with a reason.
({Expression? number, String? reason}) radiusNumber(Expression e, EditContext ctx) {
  Expression? inner;
  if (e is InstanceCreationExpression || e is MethodInvocation) {
    final (typeName, ctorName, args) = switch (e) {
      InstanceCreationExpression() => (e.constructorName.type.name.lexeme, e.constructorName.name?.name, e.argumentList),
      MethodInvocation() => ((e.target is SimpleIdentifier) ? (e.target as SimpleIdentifier).name : '', e.methodName.name, e.argumentList),
      _ => ('', null, null),
    };
    final positional = args == null ? const <Expression>[] : positionalArguments(args);
    if (typeName == 'BorderRadius' && ctorName == 'circular' && positional.length == 1) {
      inner = positional.first;
    } else if (typeName == 'BorderRadius' && ctorName == 'all' && positional.length == 1) {
      final r = positional.first;
      final (rType, rCtor, rArgs) = switch (r) {
        InstanceCreationExpression() => (r.constructorName.type.name.lexeme, r.constructorName.name?.name, r.argumentList),
        MethodInvocation() => ((r.target is SimpleIdentifier) ? (r.target as SimpleIdentifier).name : '', r.methodName.name, r.argumentList),
        _ => ('', null, null),
      };
      final rPos = rArgs == null ? const <Expression>[] : positionalArguments(rArgs);
      if (rType == 'Radius' && rCtor == 'circular' && rPos.length == 1) inner = rPos.first;
    } else if (typeName == 'BorderRadius' || typeName == 'BorderRadiusDirectional') {
      return (number: null, reason: 'The corners are set one by one (`${ctx.textOf(e)}`). Change them in the code.');
    }
  }
  if (e is PrefixedIdentifier && e.prefix.name == 'BorderRadius' && e.identifier.name == 'zero') {
    return (number: null, reason: null);
  }
  if (inner == null) {
    return (number: null, reason: 'The radius comes from `${ctx.textOf(e)}`. Change it in the code.');
  }
  if (inner is IntegerLiteral || inner is DoubleLiteral) return (number: inner, reason: null);
  return (number: null, reason: 'The radius comes from `${ctx.textOf(inner)}`. Change it in the code.');
}

/// The radius text to insert. `BorderRadius.circular` isn't const, so a
/// constant context gets the const-safe `all(Radius.circular(n))` form.
String _radiusText(double value, bool constant) {
  final n = formatNumber(value);
  return constant ? 'BorderRadius.all(Radius.circular($n))' : 'BorderRadius.circular($n)';
}

bool _constant(InstanceCreationExpression e) => e.isConst || e.inConstantContext;

/// Sets one radius for all corners of [widget].
List<SourceEdit> setCornerRadius(InstanceCreationExpression widget, String widgetName, double value, EditContext ctx) {
  final spot = radiusSpot(widget, widgetName, ctx);
  switch (spot) {
    case RadiusRefused(:final reason):
      throw EngineException(ErrorCode.nonLiteralValue, reason);
    case RadiusArgument(:final list, :final owner, :final expression):
      if (expression == null) {
        if (value == 0) return const [];
        return [insertNamedArgument(list, 'borderRadius: ${_radiusText(value, _constant(owner))}', ctx)];
      }
      final read = radiusNumber(expression, ctx);
      if (read.reason != null) throw EngineException(ErrorCode.nonLiteralValue, read.reason!);
      if (read.number == null) {
        // BorderRadius.zero
        if (value == 0) return const [];
        return [SourceEdit(expression.offset, expression.length, _radiusText(value, _constant(owner)))];
      }
      final edit = replaceNumber(read.number!, value, ctx);
      return edit == null ? const [] : [edit];
    case NoDecoration(:final container, :final color):
      if (value == 0) return const [];
      final radius = 'borderRadius: ${_radiusText(value, _constant(container))}';
      if (color == null) {
        return [insertNamedArgument(container.argumentList, 'decoration: BoxDecoration($radius)', ctx)];
      }
      final colorText = ctx.textOf(color.argumentExpression);
      return [SourceEdit(color.offset, color.length, 'decoration: BoxDecoration(color: $colorText, $radius)')];
  }
}

/// The four radii (top-left, top-right, bottom-right, bottom-left) of a
/// literal BorderRadius: `circular`, `all(Radius.circular)`, `zero`, `only`,
/// `vertical` or `horizontal` with `Radius.circular(n)` / `Radius.zero`
/// values. Null when it isn't one of those (Phase 7 S2).
List<double>? cornerValues(Expression e, EditContext ctx) {
  final simple = radiusNumber(e, ctx);
  if (simple.reason == null) {
    final n = simple.number == null ? 0.0 : readNumber(simple.number!, ctx, 'radius');
    return [n, n, n, n];
  }
  final (typeName, ctorName, args) = switch (e) {
    InstanceCreationExpression() => (e.constructorName.type.name.lexeme, e.constructorName.name?.name, e.argumentList),
    MethodInvocation() => ((e.target is SimpleIdentifier) ? (e.target as SimpleIdentifier).name : '', e.methodName.name, e.argumentList),
    _ => ('', null, null),
  };
  if (typeName != 'BorderRadius' || args == null) return null;
  double? radius(String name) {
    final a = findNamedArgument(args, name)?.argumentExpression;
    if (a == null) return 0;
    if (a is PrefixedIdentifier && a.prefix.name == 'Radius' && a.identifier.name == 'zero') return 0;
    final (rType, rCtor, rArgs) = switch (a) {
      InstanceCreationExpression() => (a.constructorName.type.name.lexeme, a.constructorName.name?.name, a.argumentList),
      MethodInvocation() => ((a.target is SimpleIdentifier) ? (a.target as SimpleIdentifier).name : '', a.methodName.name, a.argumentList),
      _ => ('', null, null),
    };
    final pos = rArgs == null ? const <Expression>[] : positionalArguments(rArgs);
    if (rType != 'Radius' || rCtor != 'circular' || pos.length != 1) return null;
    final n = pos.first;
    if (n is! IntegerLiteral && n is! DoubleLiteral) return null;
    return readNumber(n, ctx, 'radius');
  }
  List<double>? all(List<double?> v) => v.any((x) => x == null) ? null : v.cast<double>();
  return switch (ctorName) {
    'only' => all([radius('topLeft'), radius('topRight'), radius('bottomRight'), radius('bottomLeft')]),
    'vertical' => all([radius('top'), radius('top'), radius('bottom'), radius('bottom')]),
    'horizontal' => all([radius('left'), radius('right'), radius('right'), radius('left')]),
    _ => null,
  };
}

String _radiiText(List<double> c, bool constant) {
  if (c.every((v) => v == c.first)) {
    return c.first == 0 ? 'BorderRadius.zero' : _radiusText(c.first, constant);
  }
  final parts = [
    for (var i = 0; i < 4; i++)
      if (c[i] != 0) '${SetRadius.cornerNames[i]}: Radius.circular(${formatNumber(c[i])})',
  ];
  return 'BorderRadius.only(${parts.join(', ')})';
}

/// Sets per-corner radii (or one radius, when [op] is uniform) of [widget].
/// A one-radius edit on a simple `circular(n)` keeps the existing literal;
/// anything else readable by [cornerValues] is rewritten as a whole.
List<SourceEdit> setCornerRadii(InstanceCreationExpression widget, String widgetName, SetRadius op, EditContext ctx) {
  final spot = radiusSpot(widget, widgetName, ctx);
  final uniform = op.uniform;
  if (uniform != null && spot is RadiusArgument && spot.expression != null && radiusNumber(spot.expression!, ctx).reason == null) {
    return setCornerRadius(widget, widgetName, uniform, ctx);
  }
  if (uniform != null && spot is! RadiusArgument) return setCornerRadius(widget, widgetName, uniform, ctx);
  if (uniform != null && spot is RadiusArgument && spot.expression == null) return setCornerRadius(widget, widgetName, uniform, ctx);
  final corners = op.perCorner ?? [op.value, op.value, op.value, op.value];
  switch (spot) {
    case RadiusRefused(:final reason):
      throw EngineException(ErrorCode.nonLiteralValue, reason);
    case NoDecoration(:final container, :final color):
      final radius = 'borderRadius: ${_radiiText(corners, _constant(container))}';
      if (color == null) return [insertNamedArgument(container.argumentList, 'decoration: BoxDecoration($radius)', ctx)];
      return [SourceEdit(color.offset, color.length, 'decoration: BoxDecoration(color: ${ctx.textOf(color.argumentExpression)}, $radius)')];
    case RadiusArgument(:final list, :final owner, :final expression):
      final text = _radiiText(corners, _constant(owner));
      if (expression == null) return [insertNamedArgument(list, 'borderRadius: $text', ctx)];
      final current = cornerValues(expression, ctx);
      if (current == null) {
        throw EngineException(ErrorCode.nonLiteralValue, 'The corners come from `${ctx.textOf(expression)}`. Change them in the code.');
      }
      if (ctx.textOf(expression) == text) return const [];
      return [SourceEdit(expression.offset, expression.length, text)];
  }
}
