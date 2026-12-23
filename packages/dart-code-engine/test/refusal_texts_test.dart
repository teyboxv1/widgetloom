import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:dart_code_engine/src/transforms/move.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// Every text the engine can refuse with, or explain a value with, read from
/// its source: whole sentences in plain words. What the user reads must not
/// name syntax tree nodes, operations or project phases (UX-016).
///
/// Left out: `invalidRequest` and `operations.dart`. They say that a request
/// was malformed, which only a bug in Widgetloom can cause.
class _Texts extends RecursiveAstVisitor<void> {
  final found = <({String text, int offset})>[];

  /// The text of [e] with every inserted value as `…`; null when it has none of its own.
  static String? _text(Expression e) => switch (e) {
        SimpleStringLiteral() => e.value,
        AdjacentStrings() => e.strings.map((s) => _text(s) ?? '').join(),
        StringInterpolation() => e.elements.map((x) => x is InterpolationString ? x.value : '…').join(),
        _ => null,
      };

  void _add(Expression e) {
    switch (e) {
      case ConditionalExpression():
        _add(e.thenExpression);
        _add(e.elseExpression);
      case BinaryExpression():
        _add(e.leftOperand);
        _add(e.rightOperand);
      case ParenthesizedExpression():
        _add(e.expression);
      default:
        if (_text(e) case final text?) found.add((text: text, offset: e.offset));
    }
  }

  void _call(String name, ArgumentList list) {
    final args = list.arguments;
    if (name == 'EngineException') {
      if (args.length == 2 && !args.first.toSource().endsWith('invalidRequest')) _add(args[1] as Expression);
    } else if (name == 'UnavailableOperation') {
      _add(args[1] as Expression);
    }
    // What to do instead, handed to the function that throws.
    if (name == 'childrenLiteral') _add(args[3] as Expression);
  }

  @override
  void visitMethodInvocation(MethodInvocation node) {
    _call(node.methodName.name, node.argumentList);
    super.visitMethodInvocation(node);
  }

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    _call(node.constructorName.type.name.lexeme, node.argumentList);
    super.visitInstanceCreationExpression(node);
  }

  @override
  void visitNamedArgument(NamedArgument node) {
    if (const {'reason', 'absentReason'}.contains(node.name.lexeme)) _add(node.argumentExpression);
    super.visitNamedArgument(node);
  }

  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    if (node.initializer case final e? when node.name.lexeme.toLowerCase().endsWith('reason')) _add(e);
    super.visitVariableDeclaration(node);
  }

  @override
  void visitAssignmentExpression(AssignmentExpression node) {
    if (node.leftHandSide.toSource() == 'reason') _add(node.rightHandSide);
    super.visitAssignmentExpression(node);
  }

  @override
  void visitFunctionDeclaration(FunctionDeclaration node) {
    if (RegExp(r'(Reason|Refusal|^wouldBreak)$').hasMatch(node.name.lexeme)) node.functionExpression.body.accept(_Returned(this));
    super.visitFunctionDeclaration(node);
  }
}

class _Returned extends RecursiveAstVisitor<void> {
  _Returned(this.texts);
  final _Texts texts;

  @override
  void visitReturnStatement(ReturnStatement node) {
    if (node.expression case final e?) texts._add(e);
  }

  @override
  void visitExpressionFunctionBody(ExpressionFunctionBody node) => texts._add(node.expression);

  @override
  void visitSwitchExpressionCase(SwitchExpressionCase node) => texts._add(node.expression);
}

final banned = RegExp(
  r'\b(literals?|constructors?|arguments?|analy[sz]ers?|syntax|AST|NamedArgument|positional|nullable|callbacks?|unbounded|bounded|subtree|'
  r'in scope|expressions?|operations?|templates?|visual(ly)?|inspect[- ]only|read[- ]only|(not|un)[- ]?supported|phase( \d+)?|out of range|'
  r'silently|stale|(set|insert|wrap|move)[A-Z]\w+)\b|\byet\b|children:|child:|null\b(?!`)',
);

void main() {
  test('dropping on a full widget names what is in it, and offers a wrap only where that works', () {
    String reason(String child) {
      final unit = parseString(content: 'final x = SizedBox(child: $child);').unit;
      final list = (unit.declarations.single as TopLevelVariableDeclaration).variables.variables.single.initializer! as MethodInvocation;
      return fullReason('SizedBox', list.argumentList.arguments.single as NamedArgument);
    }

    expect(reason('const Text("a")'), 'This SizedBox already has a Text in it, and it holds only one. Wrap that Text in a Row or Column, then drop this there.');
    expect(reason('const ListView()'), 'This SizedBox already has a ListView in it, and it holds only one. Drop this next to the SizedBox instead.');
    expect(reason('const DrinkCard()'), 'This SizedBox already has a DrinkCard in it, and it holds only one. Drop this next to the SizedBox instead.');
    expect(reason('body'), 'This SizedBox already has a widget in it, and it holds only one. Drop this next to the SizedBox instead.');
  });

  test('every refusal and note is a plain sentence', () {
    final bad = <String>[];
    var count = 0;
    for (final file in Directory('lib').listSync(recursive: true).whereType<File>()) {
      if (!file.path.endsWith('.dart') || p.basename(file.path) == 'operations.dart') continue;
      final parsed = parseString(content: file.readAsStringSync());
      final texts = _Texts();
      parsed.unit.accept(texts);
      for (final (:text, :offset) in texts.found) {
        count++;
        final why = [
          if (banned.firstMatch(text) case final m?) 'says "${m[0]}"',
          if (!RegExp('^[A-Z`…]').hasMatch(text)) 'has no capital',
          if (!RegExp(r'[.)…]$').hasMatch(text)) 'has no full stop',
          if (text.contains(';')) 'has a semicolon',
        ];
        if (why.isNotEmpty) bad.add('${p.basename(file.path)}:${parsed.lineInfo.getLocation(offset).lineNumber} ${why.join(', ')}: $text');
      }
    }
    // Well over a hundred exist: fewer means this test stopped finding them.
    expect(count, greaterThan(150));
    expect(bad, isEmpty);
  });
}
