import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'corner_radius.dart';
import 'decoration.dart';
import 'tokens.dart';
import '../project_index.dart' show packageRootOf;
import 'structure.dart' show removeArgument;
import 'edge_insets.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'icon_glyph.dart';
import 'spacers.dart';
import 'text_content.dart';
import 'text_layout.dart';

/// Refuses [op] if [widgetName] doesn't support it.
void checkOperationAllowed(String widgetName, VisualOperation op) {
  final allowed = supportedWidgets[widgetName]!;
  if (!allowed.contains(op.type)) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The ${editName(op.type)} of a $widgetName can\'t be changed here. Change it in the code.',
    );
  }
}

/// Computes the edits for [op] on the resolved widget constructor [widget].
/// [ReorderChild] is handled by `reorderChild` (it needs the whole unit).
List<SourceEdit> transformWidget(InstanceCreationExpression widget,
    String widgetName, VisualOperation op, EditContext ctx) {
  checkOperationAllowed(widgetName, op);
  final namedCtor = widget.constructorName.name?.name;

  switch (op) {
    case ComponentOperation() || SetComponentValue() || LinkColor():
      throw const EngineException(ErrorCode.invalidOperation, 'This change can\'t be made here. Make it in the code.');
    case PreviewOperation():
      throw const EngineException(ErrorCode.invalidOperation, 'This change can\'t be made here. Make it in the code.');
    case SetPadding(:final value):
      if (!buttonTypes.contains(widgetName)) {
        return setEdgeInsetsArgument(
            widget.argumentList, widget, paddingArgument[widgetName] ?? 'padding', value, ctx);
      }
      return _editButtonStyle(
        widget,
        ctx,
        newArgument: 'padding: const EdgeInsets.'
            '${canonicalEdgeInsets(value, directional: false)}',
        edit: (styleFrom) => setEdgeInsetsArgument(
            styleFrom.argumentList, styleFrom, 'padding', value, ctx),
      );

    case SetDimension(:final dimension, :final value):
      _defaultSizeConstructor(widgetName, namedCtor);
      // "Hug": remove the size so the widget takes its content's size.
      if (value.isNaN) {
        final name = singleSizeArgument[widgetName] ?? dimension;
        final arg = findNamedArgument(widget.argumentList, name);
        return arg == null ? const [] : [removeArgument(arg, ctx)];
      }
      if (value.isInfinite && widgetName != 'Container' && widgetName != 'SizedBox') {
        throw EngineException(ErrorCode.unsupportedOperation, 'A $widgetName can\'t fill its place by itself. Wrap it in a Container and set that to Fill.');
      }
      // Icons are square: width or height sets `size:` (`iconSize:` on IconButton).
      if (singleSizeArgument[widgetName] case final arg?) return _size(widget, [(arg, value)], ctx);
      if (widgetName == 'Divider') {
        if (dimension != 'height') {
          throw const EngineException(ErrorCode.unsupportedOperation, 'A Divider has no width of its own. Wrap it in a SizedBox and set the width there.');
        }
      }
      return _size(widget, [(dimension, value)], ctx);

    case SetSize(:final dimensions):
      _defaultSizeConstructor(widgetName, namedCtor);
      return _size(widget, dimensions, ctx);

    case SetTextStyle():
      if (namedCtor != null) {
        throw EngineException(
          ErrorCode.unsupportedOperation,
          'This Text is made in a special way (`Text.$namedCtor`). Change it in the code.',
        );
      }
      return _textStyle(widget, op, ctx);

    case SetColor():
      return _color(widget, widgetName, namedCtor, op, ctx);

    case SetAlignment():
      return _alignment(widget, op, ctx);

    case SetFlex():
      return _flex(widget, widgetName, op, ctx);

    case SetAlignment2D(:final value):
      return _alignment2D(widget, widgetName, value, ctx);

    case SetSpacing(:final value):
      return setGap(widget, widgetName, value, ctx).edits;

    case SetTextLayout():
      if (namedCtor != null) {
        throw EngineException(ErrorCode.unsupportedOperation, 'This Text is made in a special way (`Text.$namedCtor`). Change it in the code.');
      }
      return setTextLayout(widget, op, ctx);

    case SetText(:final value):
      if (buttonTypes.contains(widgetName)) {
        final label = buttonLabel(widget, widgetName, ctx);
        if (label.refusal case final reason?) throw EngineException(ErrorCode.nonLiteralValue, reason);
        return setTextContent(label.text!, value, ctx);
      }
      if (namedCtor != null) {
        throw EngineException(
          ErrorCode.unsupportedOperation,
          'This Text is made in a special way (`Text.$namedCtor`). Change it in the code.',
        );
      }
      return setTextContent(widget, value, ctx);

    case SetRadius(:final value, :final perCorner):
      // A CircleAvatar's radius is a plain number.
      if (widgetName == 'CircleAvatar') {
        if (perCorner != null) throw const EngineException(ErrorCode.unsupportedOperation, 'A CircleAvatar is always round. Set one radius instead.');
        return _size(widget, [('radius', value)], ctx);
      }
      if (perCorner != null) return setCornerRadii(widget, widgetName, op, ctx);
      return setCornerRadii(widget, widgetName, op, ctx);

    case SetBorder():
      return setBorder(widget, widgetName, op, ctx);

    case SetShadow():
      return setShadow(widget, widgetName, op, ctx);

    case SetClip():
      return setClip(widget, widgetName, op, ctx);

    case SetIcon(:final value):
      return setIconGlyph(widget, value, ctx);

    case SetMargin(:final value):
      if (findNamedArgument(widget.argumentList, 'margin') == null && value == const EdgeValues.all(0)) {
        return const [];
      }
      return setEdgeInsetsArgument(widget.argumentList, widget, 'margin', value, ctx);

    case SetPosition():
      if (namedCtor != null) {
        throw EngineException(
          ErrorCode.unsupportedOperation,
          'This Positioned is made in a special way (`Positioned.$namedCtor`). Move it in the code.',
        );
      }
      return _position(widget, op, ctx);

    case ReorderChild():
      throw StateError('reorderChild is computed by reorderChild()');
    case MoveWidget():
      throw StateError('moveWidget is computed by moveWidget()');
    case SetTokenValue():
      throw StateError('setTokenValue edits a token definition, not a widget');
    case SetVisible() || SetOpacity():
      throw StateError('${op.type} is computed by wrappers.dart');
    case SeveralWidgets():
      throw StateError('${op.type} is computed by several.dart');
    case DeleteWidget() || UnwrapWidget() || WrapWidget() || InsertWidget():
      throw StateError('${op.type} is computed by structure.dart');
  }
}

void _defaultSizeConstructor(String widgetName, String? namedCtor) {
  if (namedCtor != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This $widgetName sets its own size (`$widgetName.$namedCtor`). Change it in the code.',
    );
  }
}

/// Replaces existing numeric literals and inserts missing dimensions in one
/// named-argument insert. Every existing value is read (and a non-literal
/// refused) before any edit is produced.
List<SourceEdit> _size(InstanceCreationExpression widget,
    List<(String, double)> dimensions, EditContext ctx) {
  final list = widget.argumentList;
  final edits = <SourceEdit>[];
  final inserts = <String>[];
  for (final (name, value) in dimensions) {
    final arg = findNamedArgument(list, name);
    if (arg == null) {
      inserts.add('$name: ${formatNumber(value)}');
      continue;
    }
    final e = arg.argumentExpression;
    if (isDoubleInfinity(e)) {
      if (value != double.infinity) edits.add(SourceEdit(e.offset, e.length, formatNumber(value)));
      continue;
    }
    readNumber(e, ctx, name);
    final edit = replaceNumber(e, value, ctx);
    if (edit != null) edits.add(edit);
  }
  if (inserts.isNotEmpty) {
    edits.add(insertNamedArgument(list, inserts.join(', '), ctx));
  }
  return edits;
}

List<SourceEdit> _position(
    InstanceCreationExpression positioned, SetPosition op, EditContext ctx) {
  final list = positioned.argumentList;
  final edits = <SourceEdit>[];
  final inserts = <String>[];
  for (final (name, value) in op.edges) {
    final arg = findNamedArgument(list, name);
    if (arg == null) {
      inserts.add('$name: ${formatNumber(value)}');
      continue;
    }
    final e = arg.argumentExpression;
    if (_readSigned(e, ctx, name) != value) {
      edits.add(SourceEdit(e.offset, e.length, formatNumber(value, like: ctx.textOf(e))));
    }
  }
  // Positioned asserts that at most two of left/right/width (and of
  // top/bottom/height) are given.
  for (final axis in const [['left', 'right', 'width'], ['top', 'bottom', 'height']]) {
    final present = axis.where((n) =>
        findNamedArgument(list, n) != null || op.edges.any((e) => e.$1 == n));
    if (present.length > 2) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        'This Positioned already has its ${present.where((n) => findNamedArgument(list, n) != null).join(' and ')} set, and a third one would clash. Change one of those instead.',
      );
    }
  }
  if (inserts.isNotEmpty) {
    edits.add(insertNamedArgument(list, inserts.join(', '), ctx));
  }
  return edits;
}

/// A numeric literal, optionally negated (`-8`).
double _readSigned(Expression e, EditContext ctx, String what) {
  if (e is PrefixExpression && e.operator.lexeme == '-') {
    return -readNumber(e.operand, ctx, what);
  }
  return readNumber(e, ctx, what);
}

/// Edits the `style:` of a Material button: inserts
/// `style: <Button>.styleFrom(newArgument)` when there is none, otherwise
/// [edit]s an existing `styleFrom(...)` call.
List<SourceEdit> _editButtonStyle(
  InstanceCreationExpression button,
  EditContext ctx, {
  required String newArgument,
  required List<SourceEdit> Function(MethodInvocation styleFrom) edit,
}) {
  final style = findNamedArgument(button.argumentList, 'style');
  if (style == null) {
    if (button.isConst || button.inConstantContext) {
      throw const EngineException(
        ErrorCode.constContext,
        'This button is marked `const`, so it can\'t get its own style. Remove the `const` in the code first.',
      );
    }
    final typeText = ctx.textOf(button.constructorName.type);
    return [
      insertNamedArgument(button.argumentList,
          'style: $typeText.styleFrom($newArgument)', ctx),
    ];
  }

  final expr = style.argumentExpression;
  if (expr is MethodInvocation &&
      expr.methodName.name == 'styleFrom' &&
      FlutterType.expressionIs(expr, {'ButtonStyle'})) {
    return edit(expr);
  }
  throw _nonLiteral('style', ctx.textOf(expr));
}

const _fontWeightValues = {
  'w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900', //
  'normal', 'bold',
};

/// The `style: TextStyle(...)` literal of [text], or null if it has no style.
InstanceCreationExpression? _textStyleLiteral(
    InstanceCreationExpression text, EditContext ctx) {
  final style = findNamedArgument(text.argumentList, 'style');
  if (style == null) return null;
  final expr = style.argumentExpression;
  if (expr is! InstanceCreationExpression ||
      expr.constructorName.name != null ||
      !FlutterType.expressionIs(expr, {'TextStyle'})) {
    throw _nonLiteral('style', ctx.textOf(expr));
  }
  return expr;
}

List<SourceEdit> _textStyle(
    InstanceCreationExpression text, SetTextStyle op, EditContext ctx) {
  String weightText(String prefix) => '$prefix.${op.fontWeight}';

  final expr = _textStyleLiteral(text, ctx);
  if (expr == null) {
    final parts = [
      if (op.fontSize != null) 'fontSize: ${formatNumber(op.fontSize!)}',
      if (op.fontWeight != null) 'fontWeight: ${weightText('FontWeight')}',
      if (op.lineHeight != null) 'height: ${formatNumber(op.lineHeight!)}',
    ];
    return [
      insertNamedArgument(text.argumentList,
          'style: ${constPrefixFor(text)}TextStyle(${parts.join(', ')})', ctx),
    ];
  }

  final edits = <SourceEdit>[];
  final inserts = <String>[];

  if (op.fontSize case final size?) {
    final arg = findNamedArgument(expr.argumentList, 'fontSize');
    if (arg != null) {
      readNumber(arg.argumentExpression, ctx, 'text size');
      final e = replaceNumber(arg.argumentExpression, size, ctx);
      if (e != null) edits.add(e);
    } else {
      inserts.add('fontSize: ${formatNumber(size)}');
    }
  }

  if (op.lineHeight case final height?) {
    final arg = findNamedArgument(expr.argumentList, 'height');
    if (arg != null) {
      readNumber(arg.argumentExpression, ctx, 'line height');
      final e = replaceNumber(arg.argumentExpression, height, ctx);
      if (e != null) edits.add(e);
    } else {
      inserts.add('height: ${formatNumber(height)}');
    }
  }

  if (op.fontWeight case final weight?) {
    final arg = findNamedArgument(expr.argumentList, 'fontWeight');
    if (arg == null) {
      inserts.add('fontWeight: ${weightText('FontWeight')}');
    } else {
      final w = arg.argumentExpression;
      final String current;
      final String replacement;
      if (w is PrefixedIdentifier &&
          _fontWeightValues.contains(w.identifier.name) &&
          FlutterType.expressionIs(w, {'FontWeight'})) {
        current = w.identifier.name;
        replacement = weightText(ctx.textOf(w.prefix));
      } else if (w is DotShorthandPropertyAccess &&
          _fontWeightValues.contains(w.propertyName.name)) {
        current = w.propertyName.name;
        replacement = '.$weight';
      } else {
        throw _nonLiteral('text weight', ctx.textOf(w));
      }
      if (current != weight) {
        edits.add(SourceEdit(w.offset, w.length, replacement));
      }
    }
  }

  if (inserts.isNotEmpty) {
    edits.add(insertNamedArgument(expr.argumentList, inserts.join(', '), ctx));
  }
  return edits;
}

// -------------------------------------------------------------------- color

List<SourceEdit> _color(InstanceCreationExpression widget, String widgetName,
    String? namedCtor, SetColor op, EditContext ctx) {
  final available = colorArguments[widgetName]!;
  final argName = available[op.property];
  if (argName == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      '$widgetName has no ${op.property} to set '
      '(it supports: ${available.keys.join(', ')})',
    );
  }

  if (widgetName == 'Text') {
    if (namedCtor != null) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        'This Text is made in a special way (`Text.$namedCtor`). Change it in the code.',
      );
    }
    final style = _textStyleLiteral(widget, ctx);
    if (style == null) {
      return [
        insertNamedArgument(widget.argumentList,
            'style: ${constPrefixFor(widget)}TextStyle(color: ${op.literal})',
            ctx),
      ];
    }
    return setColorArgument(style.argumentList, style, 'color', op, ctx);
  }

  if (buttonTypes.contains(widgetName)) {
    return _editButtonStyle(
      widget,
      ctx,
      newArgument: '$argName: ${op.constLiteral('const ')}',
      edit: (styleFrom) => setColorArgument(
          styleFrom.argumentList, styleFrom, argName, op, ctx),
    );
  }

  if (widgetName == 'Container') {
    final decoration = findNamedArgument(widget.argumentList, 'decoration');
    if (decoration != null) {
      final d = decoration.argumentExpression;
      if (d is InstanceCreationExpression &&
          d.constructorName.name == null &&
          FlutterType.expressionIs(d, {'BoxDecoration'})) {
        return setColorArgument(d.argumentList, d, 'color', op, ctx);
      }
      throw _nonLiteral('look of this box', ctx.textOf(d));
    }
  }

  return setColorArgument(widget.argumentList, widget, argName, op, ctx);
}

/// Sets the color argument [name] of [list] (owned by [host]), inserting it
/// if missing.
List<SourceEdit> setColorArgument(ArgumentList list, Expression host,
    String name, SetColor op, EditContext ctx) {
  final arg = findNamedArgument(list, name);
  if (arg == null) {
    return [
      insertNamedArgument(
          list, '$name: ${op.constLiteral(constPrefixFor(host))}', ctx),
    ];
  }
  final e = arg.argumentExpression;
  // A package token (Phase 7 S3) is replaced as a whole, by a literal or another token.
  final root = ctx.path == null ? null : packageRootOf(ctx.path!);
  if (root != null && colorTokenOf(e, root) != null) {
    if (ctx.textOf(e) == op.literal) return const [];
    return [_replaceWholeColor(e, op)];
  }
  if (op.token != null && (_isPaletteConstant(e) || (e is InstanceCreationExpression && _isColor(e)))) {
    return [_replaceWholeColor(e, op)];
  }
  if (e is InstanceCreationExpression && _isColor(e)) {
    final ctor = e.constructorName.name?.name;
    final args = e.argumentList.arguments;
    if (ctor == null && args.length == 1 && args.single is IntegerLiteral) {
      final literal = args.single as IntegerLiteral;
      if (literal.value == op.argb) return const [];
      return [
        SourceEdit(literal.offset, literal.length,
            op.literal.substring('Color('.length, op.literal.length - 1)),
      ];
    }
    if ((ctor == 'fromARGB' || ctor == 'fromRGBO') &&
        args.every((a) => a is IntegerLiteral || a is DoubleLiteral)) {
      return [_replaceWholeColor(e, op)];
    }
  }
  if (_isPaletteConstant(e)) return [_replaceWholeColor(e, op)];
  throw _nonLiteral('colour', ctx.textOf(e));
}

SourceEdit _replaceWholeColor(Expression e, SetColor op) =>
    SourceEdit(e.offset, e.length, op.constLiteral(e.inConstantContext ? '' : 'const '));

bool _isColor(Expression e) {
  final t = FlutterType.ofExpression(e);
  if (t == null) return false;
  if (t.libraryUri == 'dart:ui') return t.name == 'Color';
  return t.isFlutter &&
      const {'MaterialColor', 'MaterialAccentColor', 'CupertinoDynamicColor'}
          .contains(t.name);
}

/// `Colors.red`, `Colors.grey.shade700`, `Colors.grey[700]`,
/// `CupertinoColors.systemBlue`: palette references that are safe to
/// overwrite with a literal.
bool _isPaletteConstant(Expression e) {
  if (!_isColor(e)) return false;
  var current = e;
  while (true) {
    switch (current) {
      case IndexExpression(:final target?, :final index)
          when index is IntegerLiteral:
        current = target;
      case PropertyAccess(:final target?):
        current = target;
      case PrefixedIdentifier(:final prefix):
        final element = prefix.element;
        return element is InterfaceElement &&
            const {'Colors', 'CupertinoColors'}.contains(element.name) &&
            element.library.uri.toString().startsWith('package:flutter/');
      default:
        return false;
    }
  }
}

// ---------------------------------------------------------------- alignment

const _defaultAlignment = {'main': 'start', 'cross': 'center'};

List<SourceEdit> _alignment(
    InstanceCreationExpression flex, SetAlignment op, EditContext ctx) {
  final name = op.axis == 'main' ? 'mainAxisAlignment' : 'crossAxisAlignment';
  final enumName =
      op.axis == 'main' ? 'MainAxisAlignment' : 'CrossAxisAlignment';
  final arg = findNamedArgument(flex.argumentList, name);
  if (arg == null) {
    if (op.value == _defaultAlignment[op.axis]) return const [];
    return [
      insertNamedArgument(flex.argumentList, '$name: $enumName.${op.value}', ctx),
    ];
  }
  final e = arg.argumentExpression;
  final SimpleIdentifier id;
  if (e is PrefixedIdentifier && FlutterType.expressionIs(e, {enumName})) {
    id = e.identifier;
  } else if (e is DotShorthandPropertyAccess) {
    id = e.propertyName;
  } else {
    throw _nonLiteral(name, ctx.textOf(e));
  }
  if (id.name == op.value) return const [];
  return [SourceEdit(id.offset, id.length, op.value)];
}

List<SourceEdit> _flex(InstanceCreationExpression widget, String widgetName, SetFlex op, EditContext ctx) {
  if (op.fit != null && widgetName == 'Expanded') {
    throw const EngineException(
      ErrorCode.unsupportedOperation,
      'An Expanded always takes all of its share. Wrap the widget in a Flexible instead to choose.',
    );
  }
  final list = widget.argumentList;
  final edits = <SourceEdit>[];
  final inserts = <String>[];
  if (op.flex case final flex?) {
    final arg = findNamedArgument(list, 'flex');
    if (arg == null) {
      if (flex != 1) inserts.add('flex: $flex');
    } else {
      final e = arg.argumentExpression;
      if (e is! IntegerLiteral) {
        throw _nonLiteral('flex', ctx.textOf(e));
      }
      if (e.value != flex) edits.add(SourceEdit(e.offset, e.length, '$flex'));
    }
  }
  if (op.fit case final fit?) {
    final arg = findNamedArgument(list, 'fit');
    if (arg == null) {
      if (fit != 'loose') inserts.add('fit: FlexFit.$fit');
    } else {
      final id = _enumConstant(arg.argumentExpression, {'FlexFit'});
      if (id == null) {
        throw _nonLiteral('fit', ctx.textOf(arg.argumentExpression));
      }
      if (id.name != fit) edits.add(SourceEdit(id.offset, id.length, fit));
    }
  }
  if (inserts.isNotEmpty) edits.add(insertNamedArgument(list, inserts.join(', '), ctx));
  return edits;
}

/// The constant name of `Type.name` or `.name` when [e] is statically one of
/// [types]; null for anything else (constructors, variables, arithmetic).
SimpleIdentifier? _enumConstant(Expression e, Set<String> types) {
  if (!FlutterType.expressionIs(e, types)) return null;
  if (e is PrefixedIdentifier) {
    final prefix = e.prefix.element;
    // `Alignment.center`, not `someAlignment.x` on a variable.
    return prefix is InterfaceElement ? e.identifier : null;
  }
  if (e is DotShorthandPropertyAccess) return e.propertyName;
  return null;
}

List<SourceEdit> _alignment2D(InstanceCreationExpression widget, String widgetName, String value, EditContext ctx) {
  final list = widget.argumentList;
  final arg = findNamedArgument(list, 'alignment');
  if (arg == null) {
    // Stack defaults to AlignmentDirectional.topStart, Align to Alignment.center.
    final directional = widgetName == 'Stack';
    final constant = directional ? SetAlignment2D.directional(value) : value;
    if (directional && constant == 'topStart') return const [];
    if (widgetName == 'Align' && value == 'center') return const [];
    final type = directional ? 'AlignmentDirectional' : 'Alignment';
    return [insertNamedArgument(list, 'alignment: $type.$constant', ctx)];
  }
  final e = arg.argumentExpression;
  final id = _enumConstant(e, {'Alignment', 'AlignmentDirectional'});
  const physical = SetAlignment2D.values;
  final directionalNames = [for (final v in physical) SetAlignment2D.directional(v)];
  if (id == null || !(physical.contains(id.name) || directionalNames.contains(id.name))) {
    throw _nonLiteral('alignment', ctx.textOf(e));
  }
  final directional = FlutterType.expressionIs(e, {'AlignmentDirectional'});
  final constant = directional ? SetAlignment2D.directional(value) : value;
  if (id.name == constant) return const [];
  return [SourceEdit(id.offset, id.length, constant)];
}

/// Sets the gap of a Row or Column so that [value] is the distance seen:
/// spacers between the widgets go (see [Spacers]). [notes] says what changes
/// besides that.
({List<SourceEdit> edits, List<String> notes}) setGap(InstanceCreationExpression widget, String widgetName, double value, EditContext ctx) {
  final gap = _spacing(widget, widgetName, value, ctx);
  final spacers = spacersOf(widget, widgetName, ctx);
  if (spacers == null) return (edits: gap, notes: const []);
  final removed = spacers.edits(value);
  return (edits: [...gap, ...removed], notes: removed.isEmpty ? const [] : spacers.changes(value));
}

List<SourceEdit> _spacing(InstanceCreationExpression widget, String widgetName, double value, EditContext ctx) {
  final params = widget.constructorName.element?.formalParameters ?? const [];
  if (!params.any((p) => p.name == 'spacing')) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      "Your Flutter version has no gap for a $widgetName. Update to Flutter 3.27 or newer, or insert a SizedBox between the widgets.",
    );
  }
  final arg = findNamedArgument(widget.argumentList, 'spacing');
  if (arg == null) {
    if (value == 0) return const [];
    return [insertNamedArgument(widget.argumentList, 'spacing: ${formatNumber(value)}', ctx)];
  }
  readNumber(arg.argumentExpression, ctx, 'gap');
  return [?replaceNumber(arg.argumentExpression, value, ctx)];
}

EngineException _nonLiteral(String what, String text) {
  if (text.contains('Theme.of') || text.contains('MediaQuery.')) {
    return EngineException(
      ErrorCode.themeDerivedValue,
      'The $what follows the app theme or the screen (`$text`). Change it in the code.',
    );
  }
  return EngineException(
    ErrorCode.nonLiteralValue,
    'The $what comes from `$text`. Change it in the code.',
  );
}
