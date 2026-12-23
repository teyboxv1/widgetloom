import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/nullability_suffix.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:analyzer/source/line_info.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'structure.dart' show removeArgument;

/// A top-level function annotated with Flutter's `@Preview(...)` whose
/// returned expression is [root] (Phase 7 S5).
class PreviewFunction {
  PreviewFunction(this.function, this.annotation, this.root);

  final FunctionDeclaration function;
  final Annotation annotation;
  final InstanceCreationExpression root;

  String get name => function.name.lexeme;
  ArgumentList get annotationArguments => annotation.arguments!;

  /// Start of the copyable declaration: the first annotation (doc comments stay with the original).
  int get start => function.metadata.first.offset;
}

/// Whether [annotation] is `@Preview(...)` from `package:flutter/widget_previews.dart`.
bool isPreviewAnnotation(Annotation annotation) {
  final element = annotation.element;
  if (element is! ConstructorElement) return false;
  final cls = element.enclosingElement;
  return cls.name == 'Preview' && cls.library.uri.toString().startsWith('package:flutter/') && annotation.arguments != null;
}

/// Whether [node], in the file [path], only shows a widget in Component
/// Studio: it is in a `*.previews.dart` file or under a `@Preview`. Such code
/// is no place where the app uses something.
bool isPreviewCode(AstNode node, String path) {
  if (path.endsWith('.previews.dart')) return true;
  for (AstNode? n = node; n != null; n = n.parent) {
    if (n is AnnotatedNode && n.metadata.any(isPreviewAnnotation)) return true;
  }
  return false;
}

/// The preview function that returns [widget], or a typed refusal.
PreviewFunction locatePreview(InstanceCreationExpression widget) {
  AstNode? node = widget.parent;
  // The widget must be what the function returns: `=> Widget(...)` or `return Widget(...);`.
  if (node is ReturnStatement) {
    final block = node.parent;
    final body = block?.parent;
    if (block is! Block || body is! BlockFunctionBody || block.statements.last != node) {
      throw const EngineException(ErrorCode.unsupportedOperation, 'This cell is made by another part of the code. Change it in the code.');
    }
    node = body;
  } else if (node is! ExpressionFunctionBody) {
    throw const EngineException(ErrorCode.unsupportedOperation, 'This cell is made by another part of the code. Change it in the code.');
  }
  final expression = node?.parent;
  final function = expression?.parent;
  if (expression is! FunctionExpression || function is! FunctionDeclaration || function.parent is! CompilationUnit) {
    throw const EngineException(ErrorCode.unsupportedOperation, 'This cell is made inside a class. Change it in the code.');
  }
  final annotations = function.metadata.where(isPreviewAnnotation).toList();
  if (annotations.isEmpty) {
    throw EngineException(ErrorCode.unsupportedOperation, '${function.name.lexeme} is no preview any more. Press Refresh, then select the cell again.');
  }
  if (annotations.length > 1) {
    throw EngineException(ErrorCode.unsupportedOperation, '${function.name.lexeme} makes several cells at once. Change it in the code.');
  }
  return PreviewFunction(function, annotations.single, widget);
}

/// Edits for a preview operation on the preview that returns [widget].
/// [focusOffsetAfter] points at the constructor to select afterwards (a new variant's widget).
({List<SourceEdit> edits, int? focusOffsetAfter}) transformPreview(
    InstanceCreationExpression widget, PreviewOperation op, CompilationUnit unit, EditContext ctx, {bool constantObject = false}) {
  final preview = locatePreview(widget);
  switch (op) {
    case AddPreviewVariant(:final name):
      if (name != null) _checkName(name);
      final label = name ?? '${_previewName(preview, ctx) ?? preview.name} 2';
      return _copies(preview, unit, ctx, [(suffix: '', label: label, argument: null)]);
    case AddPreviewToggle(:final parameter):
      final p = _parameter(widget, parameter);
      if (p == null) {
        throw EngineException(ErrorCode.unsupportedOperation, '${_typeName(widget)} has no $parameter any more. Press Refresh, then try again.');
      }
      if (!p.isNamed) {
        throw EngineException(ErrorCode.unsupportedOperation, '$parameter has no name in the code, so it can\'t be switched here. Change it in the code.');
      }
      if (!p.type.isDartCoreBool) {
        throw EngineException(ErrorCode.unsupportedOperation, '$parameter is not an on/off value. Pick another one.');
      }
      final base = _previewName(preview, ctx) ?? preview.name;
      final cap = parameter[0].toUpperCase() + parameter.substring(1);
      return _copies(preview, unit, ctx, [
        (suffix: '${cap}Off', label: '$base, $parameter off', argument: (parameter, 'false')),
        (suffix: '${cap}On', label: '$base, $parameter on', argument: (parameter, 'true')),
      ]);
    case SetPreviewArgument(:final name, :final value):
      return (edits: setArgument(widget, name, value, ctx, constantObject: constantObject), focusOffsetAfter: null);
    case SetPreviewOptions():
      return (edits: _setOptions(preview, op, ctx), focusOffsetAfter: null);
  }
}

/// Refuses a name with `'`, `$` or a backslash: Dart's analysis server hands
/// names to Flutter's preview tool as code without escaping them (Dart 3.12),
/// and then no preview updates any more.
void _checkName(String name) {
  if (name.contains(RegExp(r'''['$\\\r\n]'''))) {
    throw const EngineException(ErrorCode.invalidOperation, r"Flutter can't show previews with ', $ or \ in the name. Pick another name.");
  }
}

String _typeName(InstanceCreationExpression w) => w.constructorName.type.name.lexeme;

/// The `name:` string of the annotation, if it is a plain string literal.
String? _previewName(PreviewFunction preview, EditContext ctx) {
  final arg = findNamedArgument(preview.annotationArguments, 'name');
  final e = arg?.argumentExpression;
  return e is SimpleStringLiteral ? e.value : null;
}

FormalParameterElement? _parameter(InstanceCreationExpression widget, String name) {
  final ctor = widget.constructorName.element;
  if (ctor == null) return null;
  for (final p in ctor.formalParameters) {
    if (p.name == name) return p;
  }
  return null;
}

/// A Dart single-quoted string literal for [s].
String dartString(String s) {
  final escaped = s
      .replaceAll(r'\', r'\\')
      .replaceAll("'", r"\'")
      .replaceAll(r'$', r'\$')
      .replaceAll('\n', r'\n')
      .replaceAll('\r', r'\r')
      .replaceAll('\t', r'\t');
  return "'$escaped'";
}

String _uniqueName(CompilationUnit unit, String base) {
  final taken = <String>{
    for (final d in unit.declarations)
      if (d is FunctionDeclaration) d.name.lexeme
      else if (d is ClassDeclaration) d.namePart.typeName.lexeme
      else if (d is TopLevelVariableDeclaration) ...d.variables.variables.map((v) => v.name.lexeme),
  };
  if (!taken.contains(base)) return base;
  for (var i = 2;; i++) {
    if (!taken.contains('$base$i')) return '$base$i';
  }
}

/// Inserts copies of [preview] after it. Each copy gets a unique function name
/// (the old name plus [suffix], numbered if taken), `name: label`, and
/// optionally one constructor argument set.
({List<SourceEdit> edits, int? focusOffsetAfter}) _copies(PreviewFunction preview, CompilationUnit unit, EditContext ctx,
    List<({String suffix, String label, (String, String)? argument})> specs) {
  final start = preview.start;
  final end = preview.function.end;
  final original = ctx.content.substring(start, end);
  final eol = ctx.eol;
  final buffer = StringBuffer();
  int? focus;
  final taken = <String>{};
  for (final spec in specs) {
    var fnName = _uniqueName(unit, '${preview.name}${spec.suffix}');
    while (taken.contains(fnName)) {
      fnName = '$fnName${taken.length + 1}';
    }
    taken.add(fnName);
    // Edits relative to the original declaration text.
    final local = <SourceEdit>[];
    local.add(SourceEdit(preview.function.name.offset - start, preview.function.name.length, fnName));
    final nameArg = findNamedArgument(preview.annotationArguments, 'name');
    if (nameArg != null) {
      local.add(SourceEdit(nameArg.argumentExpression.offset - start, nameArg.argumentExpression.length, dartString(spec.label)));
    } else {
      final e = insertNamedArgument(preview.annotationArguments, 'name: ${dartString(spec.label)}', ctx);
      local.add(SourceEdit(e.offset - start, e.length, e.replacement));
    }
    if (spec.argument case (final param, final value)?) {
      final existing = findNamedArgument(preview.root.argumentList, param);
      final e = existing != null
          ? SourceEdit(existing.argumentExpression.offset, existing.argumentExpression.length, value)
          : insertNamedArgument(preview.root.argumentList, '$param: $value', ctx);
      local.add(SourceEdit(e.offset - start, e.length, e.replacement));
    }
    final copy = applyEdits(original, local);
    // Where the root constructor lands in the copy.
    var rootInCopy = preview.root.offset - start;
    for (final e in local) {
      if (e.offset + e.length <= preview.root.offset - start) rootInCopy += e.replacement.length - e.length;
    }
    final prefix = '$eol$eol';
    focus ??= end + buffer.length + prefix.length + rootInCopy;
    buffer
      ..write(prefix)
      ..write(copy);
  }
  return (edits: [SourceEdit(end, 0, buffer.toString())], focusOffsetAfter: focus);
}

/// What kind of literal [e] is, for the parameters panel: null when it isn't one we edit.
String? literalKind(Expression e) {
  if (e is SimpleStringLiteral) return 'string';
  if (e is IntegerLiteral || e is DoubleLiteral) return 'number';
  if (e is PrefixExpression && e.operator.lexeme == '-' && (e.operand is IntegerLiteral || e.operand is DoubleLiteral)) return 'number';
  if (e is BooleanLiteral) return 'bool';
  if (e is NullLiteral) return 'null';
  if (e is InstanceCreationExpression || e is MethodInvocation) {
    final args = e is InstanceCreationExpression ? e.argumentList : (e as MethodInvocation).argumentList;
    final name = e is InstanceCreationExpression ? _typeName(e) : (e as MethodInvocation).methodName.name;
    if (name == 'Color' && args.arguments.length == 1 && args.arguments.single is IntegerLiteral) return 'color';
    return null;
  }
  if (e is PrefixedIdentifier) {
    if (e.prefix.name == 'Icons') return 'icon';
    final el = e.identifier.element;
    if (el is FieldElement && el.isEnumConstant) return 'enum';
    if (el is GetterElement && el.variable is FieldElement && (el.variable as FieldElement).isEnumConstant) return 'enum';
    return null;
  }
  return null;
}

/// Which value kind a parameter of [type] is edited with, or null.
String? kindForType(DartType type) {
  if (type.isDartCoreString) return 'string';
  if (type.isDartCoreInt || type.isDartCoreDouble || type.isDartCoreNum) return 'number';
  if (type.isDartCoreBool) return 'bool';
  if (type is InterfaceType) {
    final el = type.element;
    final lib = el.library.uri.toString();
    if (el.name == 'Color' && lib == 'dart:ui') return 'color';
    if (el.name == 'IconData' && lib.startsWith('package:flutter/')) return 'icon';
    if (el is EnumElement) return 'enum';
  }
  return null;
}

bool _nullable(DartType t) => t.nullabilitySuffix == NullabilitySuffix.question;

String _valueSource(PreviewValue v, DartType type, {String? like}) {
  switch (v.kind) {
    case 'string':
      return dartString(v.value as String);
    case 'number':
      final n = (v.value as num).toDouble();
      if (type.isDartCoreInt) {
        if (n != n.roundToDouble()) {
          throw const EngineException(ErrorCode.invalidOperation, 'This takes a whole number. Type one without a decimal point.');
        }
        return n.toInt().toString();
      }
      final s = formatNumber(n.abs(), like: like ?? (type.isDartCoreDouble ? '0.0' : null));
      return n < 0 ? '-$s' : s;
    case 'bool':
      return '${v.value}';
    case 'color':
      final hex = (v.value as String).substring(1).toUpperCase();
      return 'Color(0x${hex.length == 6 ? 'FF$hex' : hex})';
    case 'enum' || 'icon':
      return v.value as String;
    case 'null':
      return 'null';
  }
  throw EngineException(ErrorCode.invalidOperation, 'This value can\'t be set here. Change it in the code.');
}

/// The argument [widget] passes for [p], by name or, with [positional], by place.
Expression? _argumentFor(InstanceCreationExpression widget, FormalParameterElement p, {required bool positional}) {
  if (p.isNamed) return findNamedArgument(widget.argumentList, p.name!)?.argumentExpression;
  if (!positional) return null;
  final at = widget.constructorName.element!.formalParameters.where((o) => !o.isNamed).toList().indexOf(p);
  return positionalArguments(widget.argumentList).elementAtOrNull(at);
}

/// Sets the argument [name] of the call [widget]. A value without a name can
/// only be changed where [positional] allows it and the call has one.
/// [constantObject]: the object passed is a constant.
List<SourceEdit> setArgument(InstanceCreationExpression widget, String name, PreviewValue value, EditContext ctx,
    {bool positional = false, bool constantObject = false}) {
  final p = _parameter(widget, name);
  if (p == null) {
    throw EngineException(ErrorCode.unsupportedOperation, '${_typeName(widget)} has no $name any more. Press Refresh, then try again.');
  }
  final existing = _argumentFor(widget, p, positional: positional);
  if (!p.isNamed && (existing == null || value.kind == 'absent')) {
    throw EngineException(ErrorCode.unsupportedOperation, '$name has no name in the code, so it can\'t be set here. Change it in the code.');
  }
  if (value.kind == 'object') return _setObject(widget, p, existing, value.value as String, ctx, constant: constantObject);
  if (existing != null && literalKind(existing) == null) {
    throw EngineException(ErrorCode.nonLiteralValue,
        '$name comes from `${ctx.textOf(existing)}`. Change it in the code.');
  }
  if (value.kind == 'absent') {
    if (p.isRequired) throw EngineException(ErrorCode.unsupportedOperation, '${_typeName(widget)} needs $name, so it can\'t be left out. Type another value instead.');
    return existing == null ? const [] : [removeArgument(findNamedArgument(widget.argumentList, name)!, ctx)];
  }
  if (value.kind == 'null' && !_nullable(p.type)) {
    throw EngineException(ErrorCode.invalidOperation, '$name can\'t be empty. Type a value instead.');
  }
  final expected = kindForType(p.type);
  if (value.kind != 'null' && expected != value.kind) {
    throw EngineException(ErrorCode.invalidOperation, '$name takes another kind of value (${p.type.getDisplayString()}). Type one that fits.');
  }
  final like = existing is DoubleLiteral ? ctx.textOf(existing) : null;
  final text = _valueSource(value, p.type, like: like);
  if (existing != null) {
    if (ctx.textOf(existing) == text) return const [];
    return [SourceEdit(existing.offset, existing.length, text)];
  }
  return [insertNamedArgument(widget.argumentList, '$name: $text', ctx)];
}

/// Passes [code], one of the project's own objects, for [p]. Unless it is a
/// [constant] (`drinks[2]` is none), the call can't stay one.
List<SourceEdit> _setObject(InstanceCreationExpression widget, FormalParameterElement p, Expression? existing, String code, EditContext ctx,
    {required bool constant}) {
  if (existing != null && ctx.textOf(existing) == code) return const [];
  final keyword = widget.keyword;
  return [
    if (keyword != null && !constant)
      SourceEdit(keyword.offset, widget.constructorName.offset - keyword.offset, ''),
    if (existing != null)
      SourceEdit(existing.offset, existing.length, code)
    else
      insertNamedArgument(widget.argumentList, '${p.name}: $code', ctx),
  ];
}

List<SourceEdit> _setOptions(PreviewFunction preview, SetPreviewOptions op, EditContext ctx) {
  final args = preview.annotationArguments;
  final edits = <SourceEdit>[];
  void set(String name, String? text, {bool clear = false}) {
    final existing = findNamedArgument(args, name);
    if (clear) {
      if (existing != null) edits.add(removeArgument(existing, ctx));
      return;
    }
    if (text == null) return;
    if (existing != null) {
      if (ctx.textOf(existing.argumentExpression) != text) {
        edits.add(SourceEdit(existing.argumentExpression.offset, existing.argumentExpression.length, text));
      }
    } else {
      edits.add(insertNamedArgument(args, '$name: $text', ctx));
    }
  }

  if (op.name case final name?) _checkName(name);
  set('name', op.name == null ? null : dartString(op.name!));
  if (op.clearSize) {
    set('size', null, clear: true);
  } else if (op.width != null) {
    // Keep the existing `Size(...)` form (and `const`) when there is one.
    final existing = findNamedArgument(args, 'size')?.argumentExpression;
    final w = formatNumber(op.width!), h = formatNumber(op.height!);
    if (existing is InstanceCreationExpression && _typeName(existing) == 'Size' && existing.argumentList.arguments.length == 2) {
      final a = existing.argumentList.arguments;
      for (final (i, v) in [(0, w), (1, h)]) {
        if (ctx.textOf(a[i]) != v && !(a[i] is DoubleLiteral && formatNumber((a[i] as DoubleLiteral).value) == v)) {
          edits.add(SourceEdit(a[i].offset, a[i].length, v));
        }
      }
    } else {
      set('size', 'Size($w, $h)');
    }
  }
  set('brightness', op.brightness == null ? null : 'Brightness.${op.brightness}', clear: op.clearBrightness);
  set('textScaleFactor', op.textScaleFactor == null ? null : formatNumber(op.textScaleFactor!, like: '0.0'),
      clear: op.clearTextScaleFactor);
  // Two edits at one offset (inserting into an empty list) must not collide: merge inserts.
  return _mergeInserts(edits, ctx);
}

/// Several inserts at the same offset become one, joined the way the list is laid out.
List<SourceEdit> _mergeInserts(List<SourceEdit> edits, EditContext ctx) {
  final byOffset = <int, List<SourceEdit>>{};
  for (final e in edits) {
    (byOffset[e.offset] ??= []).add(e);
  }
  final out = <SourceEdit>[];
  for (final group in byOffset.values) {
    if (group.length == 1 || group.any((e) => e.length != 0)) {
      out.addAll(group);
      continue;
    }
    // Inserts into an empty argument list read `a: 1` each: join with ", ".
    final texts = group.map((e) => e.replacement).toList();
    final joined = texts.every((t) => !t.startsWith(',') && !t.endsWith(',') && !t.contains(ctx.eol))
        ? texts.join(', ')
        : texts.join();
    out.add(SourceEdit(group.first.offset, 0, joined));
  }
  out.sort((a, b) => a.offset.compareTo(b.offset));
  return out;
}

/// Read-only description of the preview that returns the widget at a location:
/// what the parameters panel and the cell properties show.
Map<String, Object?> describePreview(InstanceCreationExpression widget, EditContext ctx, LineInfo lineInfo) {
  final preview = locatePreview(widget);
  final args = preview.annotationArguments;
  String? text(String name) {
    final a = findNamedArgument(args, name);
    return a == null ? null : ctx.textOf(a.argumentExpression);
  }

  Map<String, Object?>? size;
  final sizeExpr = findNamedArgument(args, 'size')?.argumentExpression;
  if (sizeExpr is InstanceCreationExpression && sizeExpr.argumentList.arguments.length == 2) {
    double? num(Object e) => e is IntegerLiteral ? e.value?.toDouble() : e is DoubleLiteral ? e.value : null;
    final w = num(sizeExpr.argumentList.arguments[0]), h = num(sizeExpr.argumentList.arguments[1]);
    if (w != null && h != null) size = {'width': w, 'height': h};
  }
  final brightnessText = text('brightness');
  final scaleExpr = findNamedArgument(args, 'textScaleFactor')?.argumentExpression;
  final loc = lineInfo.getLocation(preview.annotation.offset);
  final rootLoc = lineInfo.getLocation(widget.offset);

  return {
    'functionName': preview.name,
    'widgetType': _typeName(widget),
    'annotation': {
      'line': loc.lineNumber,
      'column': loc.columnNumber,
      if (_previewName(preview, ctx) case final n?) 'name': n,
      if (findNamedArgument(args, 'group')?.argumentExpression case final SimpleStringLiteral g) 'group': g.value,
      if (size != null) 'size': size,
      if (brightnessText != null) 'brightness': brightnessText.endsWith('.dark') ? 'dark' : brightnessText.endsWith('.light') ? 'light' : brightnessText,
      if (scaleExpr is IntegerLiteral) 'textScaleFactor': scaleExpr.value?.toDouble(),
      if (scaleExpr is DoubleLiteral) 'textScaleFactor': scaleExpr.value,
      'hasTheme': findNamedArgument(args, 'theme') != null,
      'hasWrapper': findNamedArgument(args, 'wrapper') != null,
    },
    'root': {'line': rootLoc.lineNumber, 'column': rootLoc.columnNumber},
    'parameters': describeArguments(widget, ctx),
  };
}

/// What the constructor of [widget] takes and what this call passes, for
/// fields to edit it with.
List<Map<String, Object?>> describeArguments(InstanceCreationExpression widget, EditContext ctx, {bool positional = false}) {
  final ctor = widget.constructorName.element;
  final params = <Map<String, Object?>>[];
  for (final p in ctor?.formalParameters ?? const <FormalParameterElement>[]) {
    final name = p.name;
    if (name == null || name == 'key') continue;
    final kind = kindForType(p.type);
    final arg = _argumentFor(widget, p, positional: positional);
    final argKind = arg == null ? null : literalKind(arg);
    String? reason;
    if (!p.isNamed && arg == null) {
      reason = 'This value has no name in the code. Change it in the code.';
    } else if (kind == null) {
      reason = 'This kind of value (${p.type.getDisplayString()}) can\'t be typed here. Change it in the code.';
    } else if (arg != null && argKind == null) {
      reason = 'This value is worked out in the code. Change it there.';
    }
    final type = p.type;
    params.add({
      'name': name,
      'type': type.getDisplayString(),
      'required': p.isRequired,
      'named': p.isNamed,
      'nullable': _nullable(type),
      if (p.defaultValueCode != null) 'defaultValue': p.defaultValueCode,
      if (kind != null) 'kind': kind,
      if (type is InterfaceType && type.element is EnumElement)
        'options': [
          for (final c in (type.element as EnumElement).constants) '${type.element.name}.${c.name}',
        ],
      if (arg != null) 'argument': {
        'text': ctx.textOf(arg),
        if (argKind != null) 'kind': argKind,
        if (_literalValue(arg) case final v?) 'value': v,
      },
      'editable': reason == null,
      if (reason != null) 'reason': reason,
    });
  }
  return params;
}

Object? _literalValue(Expression e) {
  if (e is SimpleStringLiteral) return e.value;
  if (e is IntegerLiteral) return e.value;
  if (e is DoubleLiteral) return e.value;
  if (e is PrefixExpression && e.operator.lexeme == '-') {
    final v = _literalValue(e.operand);
    return v is num ? -v : null;
  }
  if (e is BooleanLiteral) return e.value;
  if (e is PrefixedIdentifier) return '${e.prefix.name}.${e.identifier.name}';
  if (e is InstanceCreationExpression && e.argumentList.arguments.length == 1 && e.argumentList.arguments.single is IntegerLiteral) {
    final v = (e.argumentList.arguments.single as IntegerLiteral).value;
    if (v != null) return '#${v.toRadixString(16).padLeft(8, '0').toUpperCase()}';
  }
  return null;
}
