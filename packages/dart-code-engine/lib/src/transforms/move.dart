import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../mapping/locator.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'list_entries.dart';
import 'structure.dart';

/// Moves the widget at [childOffset] out of its current parent and into
/// [newParent] where [op] says (Phase 7 S1).
///
/// The source must be a `children: [...]` entry or a `child:` argument; the
/// target a `children: [...]` list literal, or a widget with a `child`
/// parameter that has no child yet. The moved text keeps its comments and
/// is re-indented to its new depth. Refused, with nothing written, when the
/// widget uses a local variable or parameter that is not in scope at the
/// target, when the target is inside the widget itself, or when the move
/// stays in the same parent (that is `reorderChild`). Anything the analyzer
/// rejects afterwards (a const list, a required child) is refused by the
/// engine's validation.
({List<SourceEdit> edits, int focusOffsetAfter}) moveWidget(
  InstanceCreationExpression newParent,
  String parentName,
  CompilationUnit unit,
  int childOffset,
  MoveWidget op,
  EditContext ctx,
) {
  final child = WidgetLocator.run(unit, childOffset).creation;
  if (child == null) {
    throw const EngineException(
        ErrorCode.noWidgetAtLocation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
  }
  if (identical(child, newParent)) {
    throw const EngineException(
        ErrorCode.invalidOperation, 'A widget can\'t go inside itself. Drop it on another widget.');
  }
  if (newParent.offset >= child.offset && newParent.end <= child.end) {
    throw const EngineException(ErrorCode.invalidOperation,
        'This spot is inside the widget you are moving. Drop it outside of it.');
  }

  // Where the widget comes from, and the edit that removes it.
  final role = roleOf(child);
  final SourceEdit removal;
  // The widget with the comments above it, and the one at the end of its line.
  final String lead;
  final AstNode entry;
  switch (role) {
    case ListChildRole(:final list, :final index, :final parent):
      if (identical(parent, newParent)) {
        throw const EngineException(ErrorCode.invalidOperation,
            'This widget is already in here. Use Move Up or Move Down to change its place.');
      }
      removal = removeListEntry(list, index, ctx);
      entry = child;
    case NamedChildRole(:final argument, :final parent):
      if (identical(parent, newParent)) {
        throw const EngineException(ErrorCode.invalidOperation,
            'This widget is already in here. Drop it on another widget to move it.');
      }
      removal = removeArgument(argument, ctx);
      entry = argument;
    case UnknownRole():
      final name = child.constructorName.type.name.lexeme;
      final block = blockAround(child);
      throw EngineException(
        ErrorCode.unsupportedOperation,
        block != null
            ? blockItemReason(name, block)
            : 'This $name is built by a helper or a builder in the code, not written directly in its parent. Move it in the code.',
      );
  }
  lead = ownLineComments(entry, ctx);
  final tail = entryTail(entry, ctx);
  final comment = ctx.content.substring(tail.start, tail.end);
  final fromIndent = ctx.lineIndentAt(entryStart(entry, ctx));

  // Where it goes.
  final children = findNamedArgument(newParent.argumentList, 'children');
  final SourceEdit insertion;
  final int insertAt;
  final int focusInInsertion;
  if (children != null) {
    final list = childrenLiteral(newParent, parentName, ctx, 'Move the widget in the code.');
    final index = switch (op.placement) {
      final placement? => placementGap(list, placement, parentName, ctx),
      null => op.targetIndex,
    };
    if (index > list.elements.length) {
      throw EngineException(ErrorCode.invalidOperation,
          'The $parentName on screen no longer matches the code. Press Refresh, then try again.');
    }
    insertAt = _listInsertOffset(list, index, ctx);
    final indent = _listEntryIndent(list, index, ctx);
    final above = lead.isEmpty ? '' : '${_reindent(lead, fromIndent, indent, ctx.eol)}${ctx.eol}${indent ?? ''}';
    final snippet = above + _reindent(ctx.textOf(child), fromIndent, indent, ctx.eol);
    final ins = insertIntoList(list, index, snippet, ctx, comment: comment);
    insertion = ins.edit;
    focusInInsertion = ins.focus - ins.edit.offset + above.length;
  } else {
    final slot = findNamedArgument(newParent.argumentList, 'child');
    if (slot != null) {
      throw EngineException(ErrorCode.unsupportedOperation,
          fullReason(parentName, slot));
    }
    final params = newParent.constructorName.element?.formalParameters ?? const [];
    if (!params.any((p) => p.name == 'child')) {
      throw EngineException(ErrorCode.unsupportedOperation,
          '$parentName can\'t hold other widgets. Drop it next to the $parentName instead.');
    }
    if (op.placement == null && op.targetIndex != 0) {
      throw const EngineException(ErrorCode.invalidOperation,
          'There is room for only one widget here. Press Refresh, then try again.');
    }
    if (comment.isNotEmpty) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        'The comment after this widget (`${comment.trim()}`) can\'t come along into this $parentName. '
        'Move the comment to its own line above the widget, then try again.',
      );
    }
    final hostIndent = ctx.lineIndentAt(newParent.offset);
    final multiline = ctx.content
        .substring(newParent.argumentList.leftParenthesis.offset, newParent.argumentList.rightParenthesis.end)
        .contains(ctx.eol);
    final argIndent = multiline && hostIndent != null ? '$hostIndent  ' : null;
    // Comments go above `child:`, on their own line.
    final above = lead.isEmpty ? '' : '${ctx.eol}${_reindent(lead, fromIndent, argIndent, ctx.eol)}${ctx.eol}${argIndent ?? ''}';
    final argument = '${above}child: ${_reindent(ctx.textOf(child), fromIndent, argIndent, ctx.eol)}';
    insertion = insertNamedArgument(newParent.argumentList, argument, ctx);
    insertAt = insertion.offset;
    focusInInsertion = insertion.replacement.lastIndexOf(argument) + above.length + 'child: '.length;
  }

  _checkScope(child, insertAt, unit);

  // The two edits never overlap (the target is outside the moved widget, and
  // the removed range holds only the widget and its separator).
  final edits = [removal, insertion]..sort((a, b) => a.offset.compareTo(b.offset));
  final shift = removal.offset < insertion.offset ? removal.replacement.length - removal.length : 0;
  return (edits: edits, focusOffsetAfter: insertion.offset + shift + focusInInsertion);
}

int _listInsertOffset(ListLiteral list, int index, EditContext ctx) {
  final elements = list.elements;
  if (elements.isEmpty) return list.leftBracket.end;
  if (index >= elements.length) return elements.last.end;
  return entryStart(elements[index], ctx);
}

String? _listEntryIndent(ListLiteral list, int index, EditContext ctx) {
  final elements = list.elements;
  if (elements.isEmpty) {
    final base = ctx.lineIndentAt(list.leftBracket.offset);
    return base == null ? null : '$base  ';
  }
  final ref = elements[index >= elements.length ? elements.length - 1 : index];
  return ctx.lineIndentAt(entryStart(ref, ctx));
}

/// Re-indents every line after the first from [from] to [to].
String _reindent(String text, String? from, String? to, String eol) {
  if (from == null || to == null || from == to) return text;
  final lines = text.split(eol);
  return [
    lines.first,
    for (final l in lines.skip(1)) l.startsWith(from) ? '$to${l.substring(from.length)}' : l,
  ].join(eol);
}

/// Refuses the move when the widget refers to a local variable, parameter or
/// implicit `this` member that would not be visible at [target].
void _checkScope(InstanceCreationExpression child, int target, CompilationUnit unit) {
  final visitor = _ReferenceCollector();
  child.accept(visitor);
  final targetClass = _enclosingClassAt(unit, target);
  final childClass = child.thisOrAncestorOfType<ClassDeclaration>();
  for (final (name, element, nameOffset) in visitor.references) {
    if (element is LocalVariableElement || element is FormalParameterElement) {
      if (nameOffset >= child.offset && nameOffset < child.end) continue; // declared inside
      final declaration = unit.nodeCovering(offset: nameOffset);
      final scope = declaration == null ? null : _scopeOf(declaration);
      if (scope == null || target < scope.offset || target > scope.end) {
        throw EngineException(
          ErrorCode.unsupportedOperation,
          'This widget uses `$name`, which does not exist at the new place. Move it in the code.',
        );
      }
    } else if (element is FieldElement || element is MethodElement || element is GetterElement) {
      if (!identical(childClass, targetClass)) {
        throw EngineException(
          ErrorCode.unsupportedOperation,
          'This widget uses `$name` from ${childClass?.namePart.typeName.lexeme ?? 'its component'}, which the new place can\'t reach. Move it in the code.',
        );
      }
    }
  }
  if (!identical(childClass, targetClass)) {
    // Implicit `context`/`widget`/`setState` live in build methods: a
    // different class is a different build method.
    final usesBuildScope = visitor.references.any((r) => r.$1 == 'context' || r.$1 == 'widget');
    if (usesBuildScope) {
      throw const EngineException(ErrorCode.unsupportedOperation,
          'This widget uses data of the component it is in, which the new place can\'t reach. Move it in the code.');
    }
  }
}

ClassDeclaration? _enclosingClassAt(CompilationUnit unit, int offset) =>
    unit.nodeCovering(offset: offset)?.thisOrAncestorOfType<ClassDeclaration>();

/// The node whose source range a declared local is visible in.
AstNode? _scopeOf(AstNode declaration) {
  AstNode? node = declaration;
  while (node != null) {
    final parent = node.parent;
    if (parent is Block ||
        parent is ForElement ||
        parent is ForStatement ||
        parent is FunctionExpression ||
        parent is MethodDeclaration ||
        parent is FunctionDeclaration ||
        parent is ConstructorDeclaration ||
        parent is CatchClause) {
      return parent;
    }
    node = parent;
  }
  return null;
}

class _ReferenceCollector extends RecursiveAstVisitor<void> {
  final references = <(String, Element?, int)>[];

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) {
    final element = node.element;
    final parent = node.parent;
    final qualified = (parent is PrefixedIdentifier && identical(parent.identifier, node)) ||
        (parent is PropertyAccess && identical(parent.propertyName, node)) ||
        (parent is MethodInvocation && identical(parent.methodName, node) && parent.target != null) ||
        parent is Label;
    if (!qualified && element != null) {
      final offset = element.firstFragment.nameOffset ?? -1;
      references.add((node.name, element, offset));
    }
    super.visitSimpleIdentifier(node);
  }
}

/// Why [parentName], whose `child:` is [slot], takes no other widget, and what makes room.
String fullReason(String parentName, NamedArgument slot) {
  final child = slot.argumentExpression;
  final name = child is InstanceCreationExpression ? child.constructorName.type.name.lexeme : null;
  // A list inside a Row or Column gets no size of its own there, which breaks the layout.
  final wraps = name != null && !name.endsWith('View') && (supportedWidgets[name]?.contains('wrapWidget') ?? false);
  return !wraps
      ? 'This $parentName already has ${name == null ? 'a widget' : 'a $name'} in it, and it holds only one. Drop this next to the $parentName instead.'
      : 'This $parentName already has a $name in it, and it holds only one. Wrap that $name in a Row or Column, then drop this there.';
}
