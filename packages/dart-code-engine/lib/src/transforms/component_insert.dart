import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/nullability_suffix.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:path/path.dart' as p;

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'imports.dart';
import 'insert_templates.dart';
import 'structure.dart';

const _frameworkUri = 'package:flutter/src/widgets/framework.dart';

/// The constructor call that inserts a component, with every required
/// parameter filled with a value to change. [constable] is true when the call
/// can be `const`. [needs] are the classes its values name, which the file has
/// to import.
typedef ComponentCall = ({String name, List<String> arguments, bool constable, List<NeededName> needs});

/// A class, enum or constant a value names. [element] is null for one of Flutter's own
/// that `material.dart` has.
typedef NeededName = ({String name, Element? element});

/// A value to start from. [text] writes it, inside a `const` call or not;
/// [isConst] says it can be in one.
typedef Placeholder = ({String Function(bool inConst) text, bool isConst, List<NeededName> needs});

/// [call] as source: on one line when it fits in [width] columns after
/// [prefix] (`const ` or nothing), otherwise one argument per line with a
/// trailing comma (`\n`, relative indents, as dart format writes it).
String componentSource(ComponentCall call, {String prefix = '', int width = 80}) {
  final oneLine = '$prefix${call.name}(${call.arguments.join(', ')})';
  if (oneLine.length <= width || call.arguments.isEmpty) return oneLine;
  return '$prefix${call.name}(\n${call.arguments.map((a) => '  $a,\n').join()})';
}

/// True if [cls] is a Flutter widget (a subtype of `Widget`).
bool isWidgetClass(InterfaceElement cls) => cls.allSupertypes.any((t) =>
    t.element.name == 'Widget' && t.element.library.uri.toString() == _frameworkUri);

/// The nearest Flutter superclass name, for display (`StatelessWidget`).
String widgetSuperclassOf(ClassElement cls) {
  for (InterfaceType? t = cls.supertype; t != null; t = t.element.supertype) {
    if (t.element.library.uri.toString().startsWith('package:flutter/')) {
      return t.element.name ?? 'Widget';
    }
  }
  return 'Widget';
}

/// Builds the insert call for [cls], or throws [ErrorCode.unsupportedOperation]
/// with the reason it can't be filled.
ComponentCall componentCall(ClassElement cls) {
  final name = cls.name ?? '?';
  if (!isWidgetClass(cls)) {
    throw EngineException(ErrorCode.unsupportedOperation, '$name is not a widget, so it can\'t be added to a screen. Pick another component.');
  }
  if (cls.isAbstract) {
    throw EngineException(ErrorCode.unsupportedOperation, '$name is only a base for other widgets. Pick one of the widgets built on it.');
  }
  if (cls.typeParameters.isNotEmpty) {
    throw EngineException(ErrorCode.unsupportedOperation,
        '$name works with different kinds of data, and the code has to say which. Add it in the code.');
  }
  final ctor = cls.unnamedConstructor;
  if (ctor == null) {
    throw EngineException(ErrorCode.unsupportedOperation,
        '$name can only be made in a special way (`$name.something`). Add it in the code.');
  }
  final values = <(FormalParameterElement, Placeholder)>[];
  for (final param in ctor.formalParameters) {
    if (!param.isRequiredPositional && !param.isRequiredNamed) continue;
    final value = placeholderFor(param.type, param.name ?? '');
    if (value == null) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        '$name needs data from your app: `${param.name}` (${param.type.getDisplayString()}). It can\'t be added without it, so add it in the code.',
      );
    }
    values.add((param, value));
  }
  final constable = ctor.isConst && values.every((v) => v.$2.isConst);
  return (
    name: name,
    arguments: [
      for (final (param, value) in values)
        if (!param.isNamed) value.text(constable),
      for (final (param, value) in values)
        if (param.isNamed) '${param.name}: ${value.text(constable)}',
    ],
    constable: constable,
    needs: [for (final (_, value) in values) ...value.needs],
  );
}

/// `drinkName` as people write it: `Drink name`.
String readableName(String name) {
  final words = name
      .replaceAllMapped(RegExp('(?<=[a-z0-9])[A-Z]|(?<=[A-Z])[A-Z](?=[a-z])'), (m) => ' ${m[0]}')
      .replaceAll(RegExp(r'[_$\s]+'), ' ')
      .trim();
  if (words.isEmpty) return 'Text';
  final lower = words.split(' ').map((w) => w.length > 1 && w == w.toUpperCase() ? w : w.toLowerCase()).join(' ');
  return lower[0].toUpperCase() + lower.substring(1);
}

final _lengthName = RegExp(r'(width|height|size|extent|radius|diameter)$', caseSensitive: false);
final _positionName = RegExp(r'(index|offset|elevation)$', caseSensitive: false);
final _shownName = RegExp(r'^(is)?(visible|enabled)$|^show[A-Z]', caseSensitive: false);

/// A value of [type] to start from for the parameter [name], that shows
/// something where it can: the parameter's own name for a text, the first
/// value of an enum, a grey for a colour. Null when only the app has one.
Placeholder? placeholderFor(DartType type, String name) {
  Placeholder plain(String text, [List<NeededName> needs = const []]) => (text: (_) => text, isConst: true, needs: needs);
  Placeholder constructed(String text, [List<NeededName> needs = const []]) =>
      (text: (inConst) => inConst ? text : 'const $text', isConst: true, needs: needs);
  if (type is DynamicType) return plain('null');
  if (type.nullabilitySuffix == NullabilitySuffix.question) return plain('null');
  if (type.isDartCoreString) return plain("'${readableName(name)}'");
  if (type.isDartCoreInt || type.isDartCoreDouble || type.isDartCoreNum) {
    // Not 0: nothing would show at that size, and a count of 0 often is an error.
    return plain(_lengthName.hasMatch(name) ? '48' : _positionName.hasMatch(name) ? '0' : '1');
  }
  if (type.isDartCoreBool) return plain('${_shownName.hasMatch(name)}');
  if (type is FunctionType) return _callback(type, name);
  if (type is! InterfaceType) return null;

  final element = type.element;
  final library = element.library.uri.toString();
  final fromFlutter = library == 'dart:ui' || library.startsWith('package:flutter/');
  if (element is EnumElement) {
    final first = element.constants.firstOrNull?.name;
    if (element.isPrivate || first == null) return null;
    return plain('${element.name}.$first', [(name: element.name!, element: fromFlutter ? null : element)]);
  }
  if (type.isDartCoreList) {
    final single = name.length > 1 && name.endsWith('s') ? name.substring(0, name.length - 1) : name;
    final item = placeholderFor(type.typeArguments.single, single);
    // A list of what only the app has starts empty.
    if (item == null) return plain('[]');
    return (text: (inConst) => '[${item.text(inConst)}]', isConst: item.isConst, needs: item.needs);
  }
  if (type.isDartCoreMap || type.isDartCoreSet) return plain('{}');
  if (library == 'dart:core') {
    if (element.name == 'Duration') return constructed('Duration(seconds: 1)');
    if (element.name == 'DateTime') return (text: (_) => 'DateTime(2025)', isConst: false, needs: const []);
  }
  if (!fromFlutter) return null;
  return switch (element.name) {
    'Color' => constructed('Color(0xFF9E9E9E)', const [(name: 'Color', element: null)]),
    'IconData' => plain('Icons.star', const [(name: 'Icons', element: null)]),
    'Widget' => constructed("Text('${readableName(name)}')", const [(name: 'Text', element: null)]),
    _ => null,
  };
}

/// A callback that does nothing, or returns a value to start from.
Placeholder? _callback(FunctionType type, String name) {
  if (type.formalParameters.any((f) => f.isRequiredNamed)) return null;
  final names = <String>[];
  for (final f in type.formalParameters.where((f) => f.isRequiredPositional)) {
    var n = f.name;
    if (n == null || n.isEmpty || n.startsWith('_') || names.contains(n)) {
      n = names.isEmpty ? 'value' : 'value${names.length + 1}';
    }
    names.add(n);
  }
  final head = '(${names.join(', ')})';
  final returned = type.returnType;
  Placeholder stub(String text) => (text: (_) => text, isConst: false, needs: const []);
  if (returned is VoidType) return stub('$head {}');
  if (returned.isDartAsyncFuture && (returned as InterfaceType).typeArguments.single is VoidType) return stub('$head async {}');
  final value = placeholderFor(returned, name);
  if (value == null) return null;
  return (text: (_) => '$head => ${value.text(false)}', isConst: false, needs: value.needs);
}

/// Finds [className] in [libraryUri] and checks it belongs to the package at
/// [packageRoot] and can be named from [unit].
Future<ClassElement> resolveComponent({
  required ResolvedUnitResult resolved,
  required String className,
  required String libraryUri,
  required String packageRoot,
}) async {
  final lib = await resolved.session.getLibraryByUri(libraryUri);
  if (lib is! LibraryElementResult) {
    throw EngineException(ErrorCode.unresolvedWidget,
        'The file of $className was not found. Press Refresh, then try again.');
  }
  final cls = lib.element.getClass(className);
  if (cls == null) {
    throw EngineException(ErrorCode.unresolvedWidget,
        '$className is not there any more: it was renamed or deleted. Press Refresh, then pick it again.');
  }
  final file = cls.library.firstFragment.source.fullName;
  if (!p.isWithin(packageRoot, file)) {
    throw EngineException(ErrorCode.unsupportedOperation,
        '$className comes from a package. Only your own widgets can be added here, so add it in the code.');
  }
  final here = resolved.unit.declaredFragment?.element;
  if (cls.isPrivate && here?.uri != cls.library.uri) {
    throw EngineException(ErrorCode.unsupportedOperation,
        '$className can only be used in ${p.basename(file)}, because its name starts with `_`. Rename it in the code to use it here.');
  }
  return cls;
}

/// The import [resolved] needs to name [needed], or null when the name is
/// already visible. Throws when the name means something else there, or when
/// its library is imported in a way that leaves it out.
String? importNeeded(NeededName needed, ResolvedUnitResult resolved, String packageRoot) {
  final unit = resolved.unit;
  final (:name, :element) = needed;
  final found = unit.declaredFragment!.scope.lookup(name).getter;
  if (found != null) {
    final library = found.library?.uri;
    final same = element == null
        ? library.toString() == 'dart:ui' || library.toString().startsWith('package:flutter/')
        : library == element.library?.uri;
    if (same) return null;
    throw EngineException(
      ErrorCode.unsupportedOperation,
      element is InterfaceElement && isWidgetClass(element)
          ? 'This file already uses another widget called $name. Add this one in the code.'
          : 'This file already uses something else called $name. Make this change in the code.',
    );
  }
  final String uri, file, libraryUri;
  if (element == null) {
    uri = libraryUri = 'package:flutter/material.dart';
    file = 'material.dart';
  } else {
    file = element.library!.firstFragment.source.fullName;
    libraryUri = element.library!.uri.toString();
    if (!p.isWithin(packageRoot, file)) {
      throw EngineException(ErrorCode.unsupportedOperation, 'This widget needs $name, which comes from a package this file does not import. Add it in the code.');
    }
    uri = importUriFor(unit, resolved.path, libraryFile: file, libraryUri: libraryUri, packageRoot: packageRoot);
  }
  for (final d in unit.directives.whereType<ImportDirective>()) {
    if (d.uri.stringValue == uri || d.uri.stringValue == libraryUri) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        'This file imports ${p.basename(file)} in a way that leaves out $name. Add it in the code.',
      );
    }
  }
  return uri;
}

/// Inserts the project component [op] names into [parent]'s `children:`
/// list, adding its import when it comes from another file.
Future<({List<SourceEdit> edits, int focusOffsetAfter})> insertComponent(
  InstanceCreationExpression parent,
  String parentName,
  InsertWidget op,
  ResolvedUnitResult resolved,
  String packageRoot,
  EditContext ctx,
) async {
  if (parentName == 'Scaffold') standardSnippetForScaffold(InsertWidget.component, parent);
  final (:list, :index) = childrenListFor(parent, parentName, op, ctx);
  final cls = await resolveComponent(
    resolved: resolved,
    className: op.className!,
    libraryUri: op.libraryUri!,
    packageRoot: packageRoot,
  );
  final call = componentCall(cls);
  final inConst = isConstList(list);
  if (!call.constable && inConst) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The widgets here are marked `const`, and ${cls.name} can\'t be. Remove the `const` before this list in the code, then try again.',
    );
  }
  final indent = entryIndent(list, index, ctx);
  final snippet = componentSource(call,
      prefix: call.constable && !inConst ? 'const ' : '',
      // The entry's indent and its trailing comma.
      width: 80 - indent.length - 1);
  final imports = {
    for (final needed in [(name: cls.name!, element: cls), ...call.needs]) ?importNeeded(needed, resolved, packageRoot),
  };
  final insertion = insertIntoList(list, index, reindentSnippet(snippet, list, index, ctx), ctx);
  final edits = [...addImports(resolved.unit, imports, ctx), insertion.edit]..sort((a, b) => a.offset.compareTo(b.offset));
  return (
    edits: edits,
    focusOffsetAfter: insertion.focus +
        edits.where((e) => e != insertion.edit && e.offset <= insertion.edit.offset).fold<int>(0, (n, e) => n + e.replacement.length),
  );
}
