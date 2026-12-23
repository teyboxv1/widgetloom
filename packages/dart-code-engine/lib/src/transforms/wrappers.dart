import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'structure.dart';

/// `Visibility` / `Opacity` wrappers (Phase 7 S2).
///
/// The operation targets either the wrapper itself or the widget directly
/// inside its `child:`. Hiding (or opacity below 1) updates an existing
/// wrapper or adds one; showing (or opacity 1) removes a wrapper that holds
/// nothing but that value and the child, and otherwise sets the value.
({List<SourceEdit> edits, int focusOffsetAfter}) setWrapperValue(
  InstanceCreationExpression widget,
  String widgetName,
  VisualOperation op,
  EditContext ctx,
) {
  final (wrapperName, argName, text, neutral) = switch (op) {
    SetVisible(:final visible) => ('Visibility', 'visible', '$visible', visible),
    SetOpacity(:final value) => ('Opacity', 'opacity', formatNumber(value), value == 1),
    _ => throw StateError('not a wrapper operation: ${op.type}'),
  };

  final wrapper = _wrapperOf(widget, widgetName, wrapperName);
  if (wrapper == null) {
    if (neutral) return (edits: const [], focusOffsetAfter: widget.offset);
    final wrapped = wrapInPlace(widget, wrapperName, '$argName: $text', ctx);
    return (edits: wrapped.edits, focusOffsetAfter: wrapped.widgetAfter);
  }

  final arg = findNamedArgument(wrapper.argumentList, argName);
  final others = wrapper.argumentList.arguments
      .where((a) => !(a is NamedArgument && (a.name.lexeme == argName || a.name.lexeme == 'child')));
  final child = findNamedArgument(wrapper.argumentList, 'child')?.argumentExpression;
  if (neutral && others.isEmpty) {
    if (child == null) {
      throw EngineException(ErrorCode.unsupportedOperation, 'This $wrapperName has nothing in it to keep. Delete it instead.');
    }
    final unwrapped = unwrapWidget(wrapper, wrapperName, ctx);
    return unwrapped;
  }

  final List<SourceEdit> edits;
  if (arg == null) {
    edits = [insertNamedArgument(wrapper.argumentList, '$argName: $text', ctx)];
  } else {
    final e = arg.argumentExpression;
    if (op is SetVisible) {
      if (e is! BooleanLiteral) {
        throw EngineException(ErrorCode.nonLiteralValue, 'Your code decides whether this shows (`${ctx.textOf(e)}`). Change it in the code.');
      }
      edits = e.value == (op).visible ? const [] : [SourceEdit(e.offset, e.length, text)];
    } else {
      readNumber(e, ctx, 'opacity');
      final edit = replaceNumber(e, (op as SetOpacity).value, ctx);
      edits = edit == null ? const [] : [edit];
    }
  }
  final target = identical(wrapper, widget) ? widget : widget;
  var focus = target.offset;
  for (final e in edits) {
    if (e.offset < target.offset) focus += e.replacement.length - e.length;
  }
  return (edits: edits, focusOffsetAfter: focus);
}

/// The [wrapperName] literal that is [widget] itself or directly holds it as `child:`.
InstanceCreationExpression? _wrapperOf(InstanceCreationExpression widget, String widgetName, String wrapperName) {
  bool isWrapper(InstanceCreationExpression e) =>
      e.constructorName.name == null && FlutterType.expressionIs(e, {wrapperName});
  if (widgetName == wrapperName) {
    if (!isWrapper(widget)) {
      throw EngineException(ErrorCode.unsupportedOperation,
          'This $wrapperName is made in a special way (`$wrapperName.${widget.constructorName.name?.name}`). Change it in the code.');
    }
    return widget;
  }
  if (roleOf(widget) case NamedChildRole(:final parent) when isWrapper(parent)) return parent;
  return null;
}
