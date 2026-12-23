import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:path/path.dart' as p;

/// Where a value written as a name in the code is declared.
class ValueOrigin {
  const ValueOrigin({required this.name, required this.file, required this.line, required this.column});

  /// The declared name alone: `name` for `drink.name`.
  final String name;
  final String file;
  final int line;
  final int column;

  Map<String, Object?> toJson() => {'name': name, 'file': file, 'line': line, 'column': column};
}

/// The declaration in the package at [packageRoot] that [e] reads, or null
/// when it is not known for sure, is outside the package, or is in a file that
/// a tool writes ([isGenerated]): opening that would point at the wrong place.
///
/// A value made from another (`drink.price.toStringAsFixed(2)`, `names[0]`)
/// counts as read from it. Text with exactly one value mixed in is read from
/// that one; with more there is no single place.
ValueOrigin? valueOriginOf(Expression? e, String packageRoot, bool Function(String path, String content) isGenerated) {
  final (Element? element, Expression? target) = switch (e) {
    SimpleIdentifier() => (e.element, null),
    PrefixedIdentifier() => (e.identifier.element, e.prefix),
    PropertyAccess() => (e.propertyName.element, e.target),
    MethodInvocation() => (e.methodName.element, e.target),
    IndexExpression() => (null, e.target),
    PostfixExpression() => (null, e.operand),
    ParenthesizedExpression() => (null, e.expression),
    StringInterpolation() => (null, _onlyValue(e)),
    _ => (null, null),
  };
  final found = _declared(element, packageRoot, isGenerated);
  if (found != null || target == null) return found;
  // Declared by the user, but not to be opened: what it is read from is not where the words are.
  if (element?.firstFragment.libraryFragment?.source.fullName case final file? when p.isWithin(packageRoot, file)) return null;
  // A class or an import name before the dot is not a value.
  if (target case Identifier(element: InterfaceElement() || PrefixElement())) return null;
  return valueOriginOf(target, packageRoot, isGenerated);
}

Expression? _onlyValue(StringInterpolation e) {
  final values = e.elements.whereType<InterpolationExpression>().toList();
  return values.length == 1 ? values.single.expression : null;
}

ValueOrigin? _declared(Element? element, String packageRoot, bool Function(String, String) isGenerated) {
  final candidates = [
    if (element is PropertyAccessorElement) ...[element, element.variable] else if (element is VariableElement || element is ExecutableElement) element!,
  ];
  for (final c in candidates) {
    final fragment = c.firstFragment;
    final library = fragment.libraryFragment;
    final offset = fragment.nameOffset;
    final name = c.name;
    if (library == null || offset == null || name == null) continue;
    final file = library.source.fullName;
    if (!p.isWithin(packageRoot, file) || isGenerated(file, library.source.contents.data)) return null;
    final at = library.lineInfo.getLocation(offset);
    return ValueOrigin(name: name, file: file, line: at.lineNumber, column: at.columnNumber);
  }
  return null;
}
