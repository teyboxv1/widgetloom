import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'structure.dart' show removeArgument, wrapSourceWith;
import 'widget_transforms.dart';

/// Where a widget sits in a `Row`, `Column` or `Flex` written in this file.
///
/// Along the main [axis] of a flex a child gets no size limit, so
/// `double.infinity` throws there: only `Expanded` makes it fill.
class FlexPlace {
  const FlexPlace({required this.parent, required this.axis, this.inside, this.plain = false, this.through});

  /// `Row`, `Column` or `Flex`.
  final String parent;

  /// The size argument of the main axis: `width` or `height`. Null for a
  /// `Flex` whose `direction:` is not written as `Axis.horizontal/vertical`.
  final String? axis;

  /// `Expanded` or `Flexible` when that is what the widget is directly in.
  final InstanceCreationExpression? inside;

  /// [inside] is an `Expanded` with nothing but its `child:`.
  final bool plain;

  /// Another widget between this one and the flex (`Opacity`, `Padding`).
  final String? through;

  bool get direct => inside == null && through == null;
  String? get insideName => inside == null ? null : FlutterType.ofExpression(inside!)?.name;

  Map<String, Object?> toJson() => {
        'parent': parent,
        if (axis != null) 'axis': axis,
        if (inside != null) 'inside': insideName,
        if (inside != null) 'plain': plain,
        if (through != null) 'through': through,
      };
}

/// The widgets whose size Widgetloom can make fill or put inside `Expanded`.
const fillable = {'Container', 'SizedBox'};

/// Wrappers that pass a missing size limit on to their child.
const _passOn = {
  'Padding', 'Opacity', 'Visibility', 'Align', 'Center', 'DecoratedBox', 'ClipRRect', 'ClipOval', //
  'GestureDetector', 'InkWell', 'Card', 'Semantics', 'Tooltip', 'Hero', 'SafeArea',
};

/// Null when [widget] is not (as far as this file shows) in a flex.
FlexPlace? flexPlaceOf(InstanceCreationExpression widget) {
  InstanceCreationExpression node = widget;
  InstanceCreationExpression? inside;
  String? through;
  while (true) {
    final (:argument, :host) = _directHost(node);
    if (host == null) return null;
    if (argument == 'children') {
      if (!FlutterType.expressionIs(host, const {'Row', 'Column', 'Flex'})) return null;
      final name = FlutterType.ofExpression(host)!.name;
      return FlexPlace(
        parent: name,
        axis: switch (name) { 'Row' => 'width', 'Column' => 'height', _ => _flexAxis(host) },
        inside: inside,
        plain: inside != null &&
            FlutterType.expressionIs(inside, const {'Expanded'}) &&
            inside.argumentList.arguments.length == 1,
        through: through,
      );
    }
    if (FlutterType.expressionIs(host, const {'Expanded', 'Flexible'})) {
      // Something between the Expanded and the widget: the Expanded gives that a limit, not a child of a flex anymore.
      if (through != null || inside != null) return null;
      inside = host;
    } else if (inside == null && FlutterType.expressionIs(host, _passOn)) {
      through ??= FlutterType.ofExpression(host)!.name;
    } else {
      return null;
    }
    node = host;
  }
}

String? _flexAxis(InstanceCreationExpression flex) {
  final direction = findNamedArgument(flex.argumentList, 'direction')?.argumentExpression;
  return switch (direction?.toSource()) {
    'Axis.horizontal' => 'width',
    'Axis.vertical' => 'height',
    _ => null,
  };
}

/// The constructor call [node] is certainly a child of: written as its
/// `child:`, or in its `children:` list directly or as what an `if`, `for`,
/// `...[]` or `a ? b : c` there makes. A helper call in between says nothing
/// about where the widget goes.
({String? argument, InstanceCreationExpression? host}) _directHost(InstanceCreationExpression widget) {
  AstNode node = widget;
  while (true) {
    final parent = node.parent;
    switch (parent) {
      case ParenthesizedExpression():
      case ConditionalExpression() when !identical(parent.condition, node):
      case ForElement():
      case IfElement() when identical(parent.thenElement, node) || identical(parent.elseElement, node):
      case SpreadElement():
        node = parent!;
      case ListLiteral() when parent.parent is SpreadElement || _isChildren(parent):
        node = parent;
      case NamedArgument(:final name) when name.lexeme == 'child' || name.lexeme == 'children':
        final host = parent.parent?.parent;
        return host is InstanceCreationExpression && host.constructorName.name == null
            ? (argument: name.lexeme, host: host)
            : (argument: null, host: null);
      default:
        return (argument: null, host: null);
    }
  }
}

bool _isChildren(ListLiteral list) {
  final parent = list.parent;
  return parent is NamedArgument && parent.name.lexeme == 'children';
}

typedef SizeChange = ({List<SourceEdit> edits, int? focusOffsetAfter, String? expanded});

/// `setDimension` and `setSize`, including what they need around a widget in
/// a flex: Fill along the main axis wraps it in `Expanded`, and a number or
/// Hug takes a plain `Expanded` away again. [SizeChange.expanded] is `added`
/// or `removed` when that happened.
SizeChange changeSize(
  InstanceCreationExpression widget,
  String widgetName,
  VisualOperation op,
  EditContext ctx,
) {
  SizeChange plain() =>
      (edits: transformWidget(widget, widgetName, op, ctx), focusOffsetAfter: null, expanded: null);
  if (!fillable.contains(widgetName) || widget.constructorName.name != null) return plain();
  final place = flexPlaceOf(widget);
  // Only asked for when the running app has it in a flex without a limit, so infinity would throw.
  final needsExpanded = op is SetDimension && op.value.isInfinite && op.expand;
  EngineException elsewhere() => EngineException(ErrorCode.unsupportedOperation,
      'The Row or Column around this $widgetName is written in another part of the code, so Expanded can\'t be added here.');
  if (place == null) return needsExpanded ? throw elsewhere() : plain();
  final axis = place.axis;
  final onAxis = switch (op) {
    SetDimension(:final dimension) => axis == null || dimension == axis,
    SetSize(:final width, :final height) => axis == null || (axis == 'width' ? width : height) != null,
    _ => false,
  };
  if (!onAxis) return needsExpanded ? throw elsewhere() : plain();

  if (op case SetDimension(:final dimension, :final value, :final expand) when value.isInfinite) {
    // Expanded already gives it the whole space; a size inside has no effect.
    if (place.insideName == 'Expanded') return (edits: const [], focusOffsetAfter: null, expanded: null);
    if (place.insideName == 'Flexible') return plain();
    if (axis == null) {
      throw EngineException(ErrorCode.unsupportedOperation,
          'The direction of this Flex is decided while the app runs, so Fill can\'t be written for it. Change it in the code.');
    }
    if (place.through case final wrapper?) {
      throw EngineException(ErrorCode.unsupportedOperation,
          'The $wrapper around this $widgetName is what the ${place.parent} sizes, so filling the $dimension has to start there. Wrap the $wrapper in Expanded.');
    }
    if (!expand) {
      throw EngineException(ErrorCode.unsupportedOperation,
          'A ${place.parent} gives its children no $dimension limit, so this $widgetName can only fill it inside an Expanded.');
    }
    final arg = findNamedArgument(widget.argumentList, dimension);
    final inner = ctx.textOf(widget);
    final indent = '${ctx.lineIndentAt(widget.offset) ?? ''}  ';
    final wrapped = wrapSourceWith('Expanded', '', inner, indent, ctx.eol);
    final at = wrapped.indexOf(inner);
    return (
      edits: [
        SourceEdit(widget.offset, 0, wrapped.substring(0, at)),
        if (arg != null) removeArgument(arg, ctx),
        SourceEdit(widget.end, 0, wrapped.substring(at + inner.length)),
      ],
      focusOffsetAfter: widget.offset + at,
      expanded: 'added',
    );
  }

  if (place.insideName != 'Expanded') return plain();
  final wrapper = place.inside!;
  final what = axis ?? 'size';
  if (axis == null || !place.plain) {
    throw EngineException(ErrorCode.unsupportedOperation,
        'The Expanded around this $widgetName sets its $what, so another $what would have no effect. '
        'Select the Expanded and remove it first.');
  }
  if (_hasCommentAround(widget, wrapper)) {
    throw EngineException(ErrorCode.unsupportedOperation,
        'The Expanded around this $widgetName has to go, but it has a comment in it. Move the comment first.');
  }
  return (
    edits: [
      SourceEdit(wrapper.offset, widget.offset - wrapper.offset, ''),
      ...transformWidget(widget, widgetName, op, ctx),
      SourceEdit(widget.end, wrapper.end - widget.end, ''),
    ],
    focusOffsetAfter: wrapper.offset,
    expanded: 'removed',
  );
}

/// A comment inside [wrapper] and outside [widget], which removing it would lose.
bool _hasCommentAround(InstanceCreationExpression widget, InstanceCreationExpression wrapper) {
  for (Token? t = wrapper.beginToken.next; t != null && t.offset <= wrapper.endToken.offset; t = t.next) {
    if (t.precedingComments != null && (t.offset <= widget.offset || t.offset >= widget.end)) return true;
  }
  return false;
}
