import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';

/// Finds the innermost constructor invocation whose *header* (optional
/// `const`/`new` keyword + constructor name) covers [offset].
///
/// Flutter's `creationLocation` points at the start of a widget constructor
/// call, so matching on the header (not the whole argument list) avoids
/// picking an outer widget whose arguments merely contain the offset.
class WidgetLocator extends RecursiveAstVisitor<void> {
  WidgetLocator(this.offset);

  final int offset;
  InstanceCreationExpression? creation;

  /// Set when the only match is an unresolved `Foo(...)` call (which parses as
  /// a [MethodInvocation] when the type is unknown).
  MethodInvocation? unresolvedInvocation;

  /// Where Flutter says the constructor call at [offset] is, which may point
  /// at its `const`: a `creationLocation` starts behind that keyword, and a
  /// named constructor without one at its own name (`shrink` in
  /// `SizedBox.shrink()`). [offset] itself when no call starts there.
  static int creationPoint(CompilationUnit unit, int offset) {
    final finder = _CallAt(offset);
    unit.accept(finder);
    return finder.point ?? offset;
  }

  static WidgetLocator run(CompilationUnit unit, int offset) =>
      WidgetLocator(offset)..visitCompilationUnit(unit);

  bool _covers(int start, int end) => offset >= start && offset <= end;

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    if (_covers(node.offset, node.constructorName.end)) {
      final current = creation;
      if (current == null || node.length < current.length) creation = node;
    }
    super.visitInstanceCreationExpression(node);
  }

  @override
  void visitMethodInvocation(MethodInvocation node) {
    if (node.target == null && _covers(node.offset, node.methodName.end)) {
      unresolvedInvocation ??= node;
    }
    super.visitMethodInvocation(node);
  }
}

class _CallAt extends RecursiveAstVisitor<void> {
  _CallAt(this.offset);

  final int offset;
  int? point;

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    if (node.offset == offset) {
      final name = node.constructorName;
      point ??= node.keyword == null ? (name.name ?? name).offset : name.offset;
    }
    super.visitInstanceCreationExpression(node);
  }
}
