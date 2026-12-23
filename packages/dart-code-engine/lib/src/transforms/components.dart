import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/nullability_suffix.dart';
import 'package:path/path.dart' as p;

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'component_insert.dart' show readableName;
import 'edit_context.dart';
import 'imports.dart';
import 'previews.dart' show isPreviewCode;

/// Another file a component operation writes (Phase 7 S7): call sites of a
/// component, or a new `*.previews.dart`.
class FileChange {
  FileChange({required this.path, required this.original, required this.edits, this.created = false})
    : newContent = applyEdits(original, edits);


  final String path;

  /// Empty for a file the change creates.
  final String original;
  final List<SourceEdit> edits;
  final bool created;
  final String newContent;
}

/// The component class a widget is built in, if it is one the engine can
/// give constructor parameters: a `StatelessWidget`, or the `State` of a
/// `StatefulWidget` declared in the same file (fields go on the widget class).
class ComponentContext {
  ComponentContext(this.widgetClass, this.kind, this.buildClass);

  /// The class that gets fields and constructor parameters.
  final ClassDeclaration widgetClass;

  /// `stateless` or `state`.
  final String kind;

  /// The class whose `build` contains the widget (the State class for `state`).
  final ClassDeclaration buildClass;

  String get name => widgetClass.namePart.typeName.lexeme;

  /// How code in `build` refers to a field.
  String reference(String field) => kind == 'state' ? 'widget.$field' : field;
}

String? _superName(ClassDeclaration c) => c.extendsClause?.superclass.name.lexeme;

/// The component around [node], or null when [node] is not inside the
/// `build` method of a StatelessWidget or of a State class.
ComponentContext? componentContextOf(AstNode node, CompilationUnit unit) {
  final method = node.thisOrAncestorOfType<MethodDeclaration>();
  final cls = node.thisOrAncestorOfType<ClassDeclaration>();
  if (method == null || cls == null || method.name.lexeme != 'build') return null;
  final superName = _superName(cls);
  if (superName == 'StatelessWidget') return ComponentContext(cls, 'stateless', cls);
  if (superName == 'State') {
    final args = cls.extendsClause!.superclass.typeArguments?.arguments;
    if (args == null || args.length != 1) return null;
    final widgetName = args.single is NamedType ? (args.single as NamedType).name.lexeme : null;
    for (final d in unit.declarations) {
      if (d is ClassDeclaration && d.namePart.typeName.lexeme == widgetName && _superName(d) == 'StatefulWidget') {
        return ComponentContext(d, 'state', cls);
      }
    }
  }
  return null;
}

/// The argument expression [argument] names on [widget]: `text` is a Text's
/// string; anything else is a named argument.
Expression? argumentExpression(InstanceCreationExpression widget, String argument) {
  final list = widget.argumentList;
  if (argument == 'text') {
    final positional = positionalArguments(list);
    if (widget.constructorName.type.name.lexeme.startsWith('Text') && positional.isNotEmpty) return positional.first;
  }
  return findNamedArgument(list, argument)?.argumentExpression;
}

FormalParameterElement? _parameterFor(InstanceCreationExpression widget, String argument) {
  final params = widget.constructorName.element?.formalParameters ?? const <FormalParameterElement>[];
  if (argument == 'text') {
    final positional = params.where((p) => p.isPositional).toList();
    if (positional.isNotEmpty) return positional.first;
  }
  for (final p in params) {
    if (p.isNamed && p.name == argument) return p;
  }
  return null;
}

/// True for an expression that can move to a call site unchanged: a
/// literal, `Color(0x…)`, `Type.value`, or a negative number.
bool isMovableLiteral(Expression e) {
  if (e is SimpleStringLiteral || e is IntegerLiteral || e is DoubleLiteral || e is BooleanLiteral) return true;
  if (e is AdjacentStrings) return e.strings.every((s) => s is SimpleStringLiteral);
  if (e is PrefixExpression && e.operator.type == TokenType.MINUS) {
    return e.operand is IntegerLiteral || e.operand is DoubleLiteral;
  }
  if (e is PrefixedIdentifier) return e.prefix.name[0].toUpperCase() == e.prefix.name[0];
  if (e is InstanceCreationExpression) {
    final args = e.argumentList.arguments;
    return e.constructorName.type.name.lexeme == 'Color' &&
        e.constructorName.name == null &&
        args.length == 1 &&
        args.single is IntegerLiteral;
  }
  return false;
}

/// The literals of [widget] that "Add parameter" can turn into component
/// parameters, for the inspector.
List<Map<String, Object?>> parameterizableArguments(InstanceCreationExpression widget, EditContext ctx) {
  final out = <Map<String, Object?>>[];
  final names = <String>[
    if (widget.constructorName.type.name.lexeme.startsWith('Text') &&
        positionalArguments(widget.argumentList).isNotEmpty)
      'text',
    for (final a in widget.argumentList.arguments)
      if (a is NamedArgument) a.name.lexeme,
  ];
  for (final name in names) {
    final e = argumentExpression(widget, name);
    if (e == null || !isMovableLiteral(e)) continue;
    final param = _parameterFor(widget, name);
    if (param == null) continue;
    out.add({'argument': name, 'text': ctx.textOf(e), 'type': _fieldType(param)});
  }
  return out;
}

String _fieldType(FormalParameterElement param) {
  final type = param.type;
  final text = type.getDisplayString();
  return type.nullabilitySuffix == NullabilitySuffix.question && text.endsWith('?')
      ? text.substring(0, text.length - 1)
      : text;
}

/// What the inspector shows about the component around [widget].
Map<String, Object?>? describeComponent(InstanceCreationExpression widget, CompilationUnit unit, EditContext ctx) {
  final component = componentContextOf(widget, unit);
  if (component == null) return null;
  return {'className': component.name, 'kind': component.kind, 'parameters': parameterizableArguments(widget, ctx)};
}

class _Names extends RecursiveAstVisitor<void> {
  final names = <String>{};
  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    names.add(node.name.lexeme);
    super.visitVariableDeclaration(node);
  }

  @override
  void visitFormalParameterList(FormalParameterList node) {
    for (final p in node.parameters) {
      if (p.name case final n?) names.add(n.lexeme);
    }
    super.visitFormalParameterList(node);
  }

  @override
  void visitDeclaredIdentifier(DeclaredIdentifier node) {
    names.add(node.name.lexeme);
    super.visitDeclaredIdentifier(node);
  }
}

/// The edits in the component's own file for "Add parameter", and the
/// argument text each call site gets. Call sites are not included.
({List<SourceEdit> edits, String literal, ComponentContext component}) addParameterEdits(
  InstanceCreationExpression widget,
  AddComponentParameter op,
  CompilationUnit unit,
  EditContext ctx,
) {
  final component = componentContextOf(widget, unit);
  if (component == null) {
    throw const EngineException(
      ErrorCode.unsupportedOperation,
      'This widget is not inside one of your own components, so there is nothing to add a parameter to. Select a widget inside a component.',
    );
  }
  final expression = argumentExpression(widget, op.argument);
  if (expression == null) {
    throw EngineException(ErrorCode.invalidOperation, 'This widget has no ${op.argument} in the code. Set it first, then add the parameter.');
  }
  if (!isMovableLiteral(expression)) {
    throw EngineException(
      ErrorCode.nonLiteralValue,
      'This value already comes from `${ctx.textOf(expression)}`. Only a fixed value can become a parameter, so change it in the code.',
    );
  }
  final param = _parameterFor(widget, op.argument);
  if (param == null) {
    throw EngineException(ErrorCode.unresolvedWidget, 'Dart could not read ${op.argument} on this widget. Run `flutter pub get`, then try again.');
  }
  final cls = component.widgetClass;
  final members = <String>{
    for (final m in cls.body.members)
      if (m is FieldDeclaration)
        for (final v in m.fields.variables) v.name.lexeme
      else if (m is MethodDeclaration)
        m.name.lexeme,
  };
  if (members.contains(op.name)) {
    throw EngineException(ErrorCode.invalidOperation, '${component.name} already uses the name ${op.name}. Type another name.');
  }
  final build = widget.thisOrAncestorOfType<MethodDeclaration>()!;
  final namesVisitor = _Names();
  build.accept(namesVisitor);
  final locals = namesVisitor.names;
  if (locals.contains(op.name)) {
    throw EngineException(ErrorCode.invalidOperation, '${component.name} already uses the name ${op.name}. Type another name.');
  }
  final ctor = cls.body.members.whereType<ConstructorDeclaration>().where((c) => c.name == null).firstOrNull;
  if (ctor == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      '${component.name} is made in a special way, so a parameter can\'t be added here. Add it in the code.',
    );
  }

  final edits = <SourceEdit>[];
  // 1. The literal becomes the field; explicit `const` above it would no longer hold.
  edits.add(SourceEdit(expression.offset, expression.length, component.reference(op.name)));
  for (AstNode? n = expression.parent; n != null && n != build; n = n.parent) {
    final keyword = switch (n) {
      InstanceCreationExpression(:final keyword?) when keyword.type == Keyword.CONST => keyword,
      TypedLiteral(:final constKeyword?) => constKeyword,
      _ => null,
    };
    if (keyword != null) {
      var end = keyword.end;
      while (end < ctx.content.length && ctx.content[end] == ' ') {
        end++;
      }
      edits.add(SourceEdit(keyword.offset, end - keyword.offset, ''));
    }
    if (n is VariableDeclarationList && n.keyword?.type == Keyword.CONST) {
      edits.add(SourceEdit(n.keyword!.offset, n.keyword!.length, 'final'));
    }
  }

  // 2. The constructor parameter.
  edits.add(_constructorParameter(ctor.parameters, 'required this.${op.name}', ctx));

  // 3. The field: after the last field, else after the constructor.
  final fields = cls.body.members.whereType<FieldDeclaration>().where((f) => !f.isStatic).toList();
  final anchor = fields.isNotEmpty ? fields.last : ctor;
  final indent = ctx.lineIndentAt(entryStart(anchor, ctx)) ?? '  ';
  final fieldText = 'final ${_fieldType(param)} ${op.name};';
  edits.add(SourceEdit(anchor.end, 0, '${ctx.eol}$indent$fieldText'));

  edits.sort((a, b) => a.offset.compareTo(b.offset));
  return (edits: edits, literal: ctx.textOf(expression), component: component);
}

SourceEdit _constructorParameter(FormalParameterList list, String text, EditContext ctx) {
  final params = list.parameters;
  final named = params.where((p) => p.isNamed).toList();
  if (named.isNotEmpty || list.leftDelimiter?.type == TokenType.OPEN_CURLY_BRACKET) {
    final close = list.rightDelimiter!;
    if (named.isEmpty) return SourceEdit(close.offset, 0, text);
    final last = named.last;
    final comma = last.endToken.next;
    if (comma != null && comma.type == TokenType.COMMA) {
      final indent = ctx.lineIndentAt(entryStart(last, ctx));
      if (indent != null) return SourceEdit(comma.end, 0, '${ctx.eol}$indent$text,');
      return SourceEdit(comma.end, 0, ' $text,');
    }
    return SourceEdit(last.end, 0, ', $text');
  }
  if (list.leftDelimiter != null) {
    throw const EngineException(
      ErrorCode.unsupportedOperation,
      'This component takes its values in a fixed order. Add the parameter in the code.',
    );
  }
  if (params.isEmpty) return SourceEdit(list.leftParenthesis.end, 0, '{$text}');
  final last = params.last;
  final comma = last.endToken.next;
  final at = comma != null && comma.type == TokenType.COMMA ? comma.end : last.end;
  return SourceEdit(at, 0, '${at == last.end ? ', ' : ' '}{$text}');
}

/// `name: literal` added to every `ClassName(...)` call in [unit] that
/// constructs [classElement]'s class (matched by name and library).
List<SourceEdit> callSiteEdits(
  CompilationUnit unit,
  EditContext ctx, {
  required String className,
  required Uri libraryUri,
  required String argumentText,
}) {
  return [for (final call in _callsOf(unit, className, libraryUri)) insertNamedArgument(call.argumentList, argumentText, ctx)];
}

/// How many of the calls [callSiteEdits] changes in [unit], the file [path], are in previews.
int previewCalls(CompilationUnit unit, String path, String className, Uri libraryUri) =>
    _callsOf(unit, className, libraryUri).where((call) => isPreviewCode(call, path)).length;

List<InstanceCreationExpression> _callsOf(CompilationUnit unit, String className, Uri libraryUri) {
  final calls = <InstanceCreationExpression>[];
  unit.accept(
    _CallSites((call) {
      final element = call.constructorName.element;
      final cls = element?.enclosingElement;
      if (cls == null || cls.name != className || cls.library.uri != libraryUri) return;
      if (call.constructorName.name != null) return; // named constructors keep their own parameters
      calls.add(call);
    }),
  );
  return calls;
}

class _CallSites extends RecursiveAstVisitor<void> {
  _CallSites(this.found);
  final void Function(InstanceCreationExpression) found;
  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    found(node);
    super.visitInstanceCreationExpression(node);
  }
}


/// Dart files under the package's `lib/` that mention [className], except [exclude].
List<String> filesMentioning(String packageRoot, String className, {required String exclude}) {
  final lib = Directory(p.join(packageRoot, 'lib'));
  if (!lib.existsSync()) return const [];
  final word = RegExp('\\b${RegExp.escape(className)}\\b');
  return [
    for (final f in lib.listSync(recursive: true, followLinks: false))
      if (f is File && f.path.endsWith('.dart') && !p.equals(f.path, exclude) && word.hasMatch(f.readAsStringSync()))
        p.normalize(f.path),
  ];
}

/// The app's theme: the one top-level `final x = ThemeData(...)` under `lib/`.
({String file, String name})? findAppTheme(String packageRoot) {
  final lib = Directory(p.join(packageRoot, 'lib'));
  if (!lib.existsSync()) return null;
  final found = <({String file, String name})>[];
  for (final f in lib.listSync(recursive: true, followLinks: false)) {
    if (f is! File || !f.path.endsWith('.dart')) continue;
    final text = f.readAsStringSync();
    if (!text.contains('ThemeData(')) continue;
    final unit = parseString(content: text, path: f.path, throwIfDiagnostics: false).unit;
    for (final d in unit.declarations) {
      if (d is! TopLevelVariableDeclaration) continue;
      for (final v in d.variables.variables) {
        final init = v.initializer;
        final name = switch (init) {
          MethodInvocation(:final methodName, target: null) => methodName.name,
          InstanceCreationExpression(:final constructorName) => constructorName.type.name.lexeme,
          _ => null,
        };
        if (name == 'ThemeData') found.add((file: p.normalize(f.path), name: v.name.lexeme));
      }
    }
  }
  return found.length == 1 ? found.single : null;
}

String _lowerFirst(String s) => s.isEmpty ? s : s[0].toLowerCase() + s.substring(1);

String _snake(String s) => s.replaceAllMapped(RegExp('(?<=[a-z0-9])([A-Z])'), (m) => '_${m[1]}').toLowerCase();

String _relativeImport(String fromFile, String toFile) =>
    p.posix.joinAll(p.split(p.relative(toFile, from: p.dirname(fromFile))));

/// The default `@Preview` for a new component: `<snake>.previews.dart` next
/// to [componentFile], created or appended to. [arguments] fills required
/// constructor parameters; null means the preview can't be written.
FileChange previewsChange({
  required String componentFile,
  required String className,
  required String arguments,
  ({String file, String name})? theme,
  String eol = '\n',
}) {
  final path = p.join(p.dirname(componentFile), '${_snake(className)}.previews.dart');
  final file = File(path);
  final fn = '${_lowerFirst(className)}Preview';
  final themeFn = '${_lowerFirst(className)}PreviewTheme';
  final componentImport = "import '${_relativeImport(path, componentFile)}';";
  if (!file.existsSync()) {
    final imports = <String>{
      if (theme != null) "import '${_relativeImport(path, theme.file)}';",
      componentImport,
    }.toList()..sort();
    final lines = [
      "import 'package:flutter/widget_previews.dart';",
      "import 'package:flutter/widgets.dart';",
      '',
      ...imports,
      '',
      if (theme != null) ...[
        'PreviewThemeData $themeFn() => PreviewThemeData(materialLight: ${theme.name}, materialDark: ${theme.name});',
        '',
      ],
      "@Preview(group: '$className', name: '$className'${theme != null ? ', theme: $themeFn' : ''})",
      'Widget $fn() => $className($arguments);',
      '',
    ];
    return FileChange(path: path, original: '', edits: [SourceEdit(0, 0, lines.join(eol))], created: true);
  }
  final original = file.readAsStringSync();
  final fileEol = original.contains('\r\n') ? '\r\n' : '\n';
  final unit = parseString(content: original, path: path, throwIfDiagnostics: false).unit;
  final taken = {
    for (final d in unit.declarations)
      if (d is FunctionDeclaration) d.name.lexeme,
  };
  var name = fn;
  for (var i = 2; taken.contains(name); i++) {
    name = '$fn$i';
  }
  final edits = <SourceEdit>[];
  final imports = unit.directives.whereType<ImportDirective>().toList();
  if (!imports.any((d) => d.uri.stringValue == _relativeImport(path, componentFile))) {
    edits.add(addImport(unit, _relativeImport(path, componentFile), EditContext(original)));
  }
  final tail = original.endsWith(fileEol) ? '' : fileEol;
  edits.add(
    SourceEdit(
      original.length,
      0,
      "$tail$fileEol@Preview(group: '$className', name: '$className')${fileEol}Widget $name() => $className($arguments);$fileEol",
    ),
  );
  return FileChange(path: path, original: original, edits: edits);
}

/// Placeholder arguments for a new component's required parameters, or null
/// when one of them has no obvious placeholder (the preview is then skipped).
String? placeholderArguments(ConstructorElement? ctor) {
  if (ctor == null) return '';
  final parts = <String>[];
  for (final p in ctor.formalParameters) {
    if (!p.isRequired || p is SuperFormalParameterElement || p.name == 'key') continue;
    final type = p.type;
    final String value;
    if (type.nullabilitySuffix == NullabilitySuffix.question) {
      value = 'null';
    } else if (type.isDartCoreString) {
      value = "'${readableName(p.name ?? '')}'";
    } else if (type.isDartCoreInt) {
      value = '0';
    } else if (type.isDartCoreDouble || type.isDartCoreNum) {
      value = '0';
    } else if (type.isDartCoreBool) {
      value = 'false';
    } else {
      return null;
    }
    parts.add(p.isNamed ? '${p.name}: $value' : value);
  }
  return parts.join(', ');
}
