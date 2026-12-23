/// Static edit coverage of a Flutter project: every widget constructor call
/// in lib/, every argument written there, and what the engine can edit.
///
///   dart run tool/coverage.dart <projectDir> <out.json>
import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/analysis_context_collection.dart';
import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;

Future<void> main(List<String> args) async {
  final root = p.normalize(p.absolute(args[0]));
  final out = args[1];
  final lib = p.join(root, 'lib');
  final files = Directory(lib).listSync(recursive: true).whereType<File>().map((f) => f.path).where((f) => f.endsWith('.dart')).toList()..sort();
  final collection = AnalysisContextCollection(includedPaths: [lib]);
  final engine = TransformEngine();
  final rows = <Map<String, Object?>>[];
  for (final file in files) {
    final unit = await collection.contextFor(file).currentSession.getResolvedUnit(file);
    if (unit is! ResolvedUnitResult) continue;
    final found = <InstanceCreationExpression>[];
    unit.unit.accept(_Widgets(found));
    for (final node in found) {
      final loc = unit.lineInfo.getLocation(node.offset);
      final inspect = await engine.inspect(InspectRequest(file: file, offset: node.constructorName.offset, workspaceRoot: root, content: unit.content));
      final json = inspect.toJson();
      final props = {for (final pr in (json['properties'] as List? ?? [])) (pr as Map)['name']: pr};
      rows.add({
        'file': p.relative(file, from: root).replaceAll(r'\', '/'),
        'line': loc.lineNumber,
        'column': loc.columnNumber,
        'widget': node.constructorName.type.name.lexeme + (node.constructorName.name == null ? '' : '.${node.constructorName.name!.name}'),
        'flutter': _isFlutter(node.staticType),
        'context': _context(node),
        'enclosingClass': node.thisOrAncestorOfType<ClassDeclaration>()?.namePart.typeName.lexeme,
        'arguments': [
          for (final a in node.argumentList.arguments)
            {
              'name': a is NamedArgument ? a.name.lexeme : '(positional)',
              'kind': _kind(a.argumentExpression2),
              'text': _short(a.argumentExpression2.toSource()),
              'full': a.argumentExpression2.toSource(),
              'isWidget': _isWidgetType(a.argumentExpression2.staticType),
              'engine': props[a is NamedArgument ? a.name.lexeme : '(positional)'],
            }
        ],
        'engineOk': json['ok'],
        'engineStatus': json['status'],
        'operations': json['operations'] ?? [],
        'unavailable': json['unavailable'] ?? [],
        'engineProperties': json['properties'] ?? [],
      });
    }
  }
  await engine.dispose();
  File(out).writeAsStringSync(const JsonEncoder.withIndent(' ').convert(rows));
  stdout.writeln('${rows.length} widget constructor calls in ${files.length} files → $out');
}

class _Widgets extends RecursiveAstVisitor<void> {
  _Widgets(this.found);
  final List<InstanceCreationExpression> found;
  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    final t = node.staticType;
    if (t is InterfaceType && _isWidget(t)) found.add(node);
    super.visitInstanceCreationExpression(node);
  }
}

bool _isWidget(InterfaceType t) =>
    [t, ...t.allSupertypes].any((s) => s.element.name == 'Widget' && s.element.library.uri.toString().startsWith('package:flutter/'));

bool _isWidgetType(DartType? t) => t is InterfaceType && _isWidget(t);

bool _isFlutter(DartType? t) => t is InterfaceType && t.element.library.uri.toString().startsWith('package:flutter/');

/// "loop" when the call sits in a collection `for` or a `.map(...)` closure.
String _context(AstNode node) {
  for (AstNode? n = node.parent; n != null; n = n.parent) {
    if (n is ForElement) return 'loop';
    if (n is FunctionExpression && n.parent?.parent is MethodInvocation && (n.parent!.parent as MethodInvocation).methodName.name == 'map') return 'loop';
    if (n is FunctionExpression && n.parent is NamedArgument && const {'builder', 'itemBuilder'}.contains((n.parent as NamedArgument).name.lexeme)) return 'builder';
    if (n is MethodDeclaration || n is FunctionDeclaration) break;
  }
  return 'plain';
}

/// A coarse kind for any argument, so properties the engine has no entry for are still counted.
String _kind(Expression e) {
  if (e is IntegerLiteral || e is DoubleLiteral || e is BooleanLiteral || e is SimpleStringLiteral || e is NullLiteral) return 'literal';
  if (e is StringInterpolation || e is AdjacentStrings) return 'expression';
  if (e is PrefixedIdentifier) {
    final owner = e.prefix.element;
    if (owner is InterfaceElement && owner.library.uri.toString().startsWith('package:flutter/')) return 'literal'; // FontWeight.w700, Colors.red, Icons.add
    return owner is InterfaceElement ? 'token' : 'variable'; // BrewColors.caramel / drink.color
  }
  if (e is PropertyAccess) return e.toSource().contains('Theme.of') ? 'theme' : 'variable';
  if (e is SimpleIdentifier) return 'variable';
  if (e is InstanceCreationExpression) {
    final t = e.staticType;
    if (t is InterfaceType && _isWidget(t)) return 'widget';
    final inner = e.argumentList.arguments.map((a) => _kind(a.argumentExpression2)).toSet();
    return inner.every((k) => k == 'literal') ? 'literal' : 'expression';
  }
  if (e is MethodInvocation) {
    final target = e.realTarget;
    if (target is SimpleIdentifier && target.element is InterfaceElement) {
      final inner = e.argumentList.arguments.map((a) => _kind(a.argumentExpression2)).toSet();
      if (inner.every((k) => k == 'literal')) return 'literal'; // BorderRadius.circular(14), EdgeInsets.all(8)
    }
    if (e.toSource().contains('Theme.of')) return 'theme';
    return 'expression';
  }
  if (e is FunctionExpression) return 'callback';
  if (e is ListLiteral) return 'children';
  if (e is ConditionalExpression) return 'expression';
  return 'expression';
}

String _short(String s) => s.length > 60 ? '${s.substring(0, 57)}...' : s;
