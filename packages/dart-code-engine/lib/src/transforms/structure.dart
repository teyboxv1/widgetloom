import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'insert_templates.dart';
import 'list_entries.dart';

const _flexParents = {'Row', 'Column', 'Flex'};
const _stackParents = {'Stack'};
const _materialTemplates = {
  'Text', 'SizedBoxHeight', 'SizedBoxWidth', 'Divider', //
  'Icon', 'Placeholder', 'Spacer', 'Container',
};

/// Where a widget sits in its parent: a `children:` list entry, a `child:`
/// argument, or neither (refused for delete/wrap-in-place checks).
sealed class WidgetRole {
  const WidgetRole();
}

class ListChildRole extends WidgetRole {
  const ListChildRole(this.list, this.index, this.parent);
  final ListLiteral list;
  final int index;
  final InstanceCreationExpression parent;
}

class NamedChildRole extends WidgetRole {
  const NamedChildRole(this.argument, this.parent);
  final NamedArgument argument;
  final InstanceCreationExpression parent;
}

class UnknownRole extends WidgetRole {
  const UnknownRole();
}

WidgetRole roleOf(InstanceCreationExpression widget) {
  AstNode? node = widget;
  while (node != null) {
    final parent = node.parent;
    if (parent is NamedArgument &&
        parent.name.lexeme == 'child' &&
        identical(parent.argumentExpression, node)) {
      final host = parent.parent?.parent;
      if (host is InstanceCreationExpression) {
        return NamedChildRole(parent, host);
      }
    }
    if (parent is ListLiteral && node is CollectionElement) {
      final elements = parent.elements;
      final index = elements.indexOf(node);
      if (index < 0) break;
      if (node is! Expression) {
        return const UnknownRole();
      }
      final named = parent.parent;
      final host = named is NamedArgument && named.name.lexeme == 'children'
          ? named.parent?.parent
          : null;
      if (host is InstanceCreationExpression) {
        return ListChildRole(parent, index, host);
      }
    }
    if (parent is InstanceCreationExpression ||
        parent is FunctionExpression ||
        parent is MethodDeclaration ||
        parent is CompilationUnit) {
      break;
    }
    node = parent;
  }
  return const UnknownRole();
}

/// Deletes [widget], returning edits and where to re-select (the parent).
({List<SourceEdit> edits, int focusOffsetAfter}) deleteWidget(
  InstanceCreationExpression widget,
  EditContext ctx,
) {
  switch (roleOf(widget)) {
    case ListChildRole(:final list, :final index, :final parent):
      return (
        edits: [removeListEntry(list, index, ctx)],
        focusOffsetAfter: parent.offset,
      );
    case NamedChildRole(:final argument, :final parent):
      return (
        edits: [
          SourceEdit(
            argument.argumentExpression.offset,
            argument.argumentExpression.length,
            'const SizedBox.shrink()',
          ),
        ],
        focusOffsetAfter: parent.offset,
      );
    case UnknownRole():
      throw const EngineException(
        ErrorCode.unsupportedOperation,
        'This widget is made by a helper or another part of the code, so it can\'t be deleted here. Delete it in the code.',
      );
  }
}

/// Replaces [widget] with its single `child:` argument.
({List<SourceEdit> edits, int focusOffsetAfter}) unwrapWidget(
  InstanceCreationExpression widget,
  String widgetName,
  EditContext ctx,
) {
  if (widget.constructorName.name != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This $widgetName is made in a special way (`$widgetName.${widget.constructorName.name!.name}`). Unwrap it in the code.',
    );
  }
  final child = findNamedArgument(widget.argumentList, 'child');
  if (child == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This $widgetName has nothing in it to keep. Delete it instead.',
    );
  }
  final children = findNamedArgument(widget.argumentList, 'children');
  if (children != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This $widgetName holds a list of widgets, so there is no single one to keep. Move them out first, then delete it.',
    );
  }
  final inner = child.argumentExpression;
  final note = ownLineComments(child, ctx);
  final cut = widget.end - inner.end;
  if (note.isEmpty) {
    return (
      edits: [SourceEdit(widget.offset, inner.offset - widget.offset, ''), SourceEdit(inner.end, cut, '')],
      focusOffsetAfter: widget.offset,
    );
  }
  // A comment above `child:` describes the widget that stays: it goes above
  // that widget's new place.
  final role = roleOf(widget);
  final place = role is NamedChildRole ? role.argument.offset : widget.offset;
  final indent = ctx.lineIndentAt(place);
  final lead = '${indent == null ? ctx.eol : ''}$note${ctx.eol}${indent ?? ''}';
  return (
    edits: [
      if (place == widget.offset)
        SourceEdit(widget.offset, inner.offset - widget.offset, lead)
      else ...[
        SourceEdit(place, 0, lead),
        SourceEdit(widget.offset, inner.offset - widget.offset, ''),
      ],
      SourceEdit(inner.end, cut, ''),
    ],
    focusOffsetAfter: widget.offset + lead.length,
  );
}

/// Wraps [widget] in [op.wrapper].
({List<SourceEdit> edits, int focusOffsetAfter}) wrapWidget(
  InstanceCreationExpression widget,
  WrapWidget op,
  EditContext ctx,
) {
  _checkWrapContext(widget, op.wrapper);
  final (:args, :inList) = _wrapperShape(op.wrapper);
  final wrapped = wrapInPlace(widget, op.wrapper, args, ctx, inList: inList);
  return (edits: wrapped.edits, focusOffsetAfter: wrapped.wrapperAfter);
}

/// The edits that put `wrapper(args, child: ...)` (or `children: [...]` when
/// [inList]) around [widget], and where both start afterwards.
///
/// The widget's own text is not part of any edit. Comments on their own lines
/// above it describe it, so they go into the wrapper with it.
({List<SourceEdit> edits, int wrapperAfter, int widgetAfter}) wrapInPlace(
  InstanceCreationExpression widget,
  String wrapper,
  String args,
  EditContext ctx, {
  bool inList = false,
}) {
  final open = '$wrapper($args${args.isEmpty ? '' : ', '}';
  final slot = inList ? 'children: [' : 'child: ';
  final close = inList ? '])' : ')';
  final role = roleOf(widget);
  final base = lineIndentOf(ctx.content, widget.offset);

  // The comments, and where they are cut from. In a list they stay where they
  // are and the wrapper opens above them.
  final described = role is NamedChildRole ? role.argument : widget;
  final note = role is UnknownRole ? '' : ownLineComments(described, ctx);
  if (note.isNotEmpty) {
    final start = entryStart(described, ctx);
    final inside = '${ctx.eol}$base  ';
    final before = inList ? '$open$slot$inside' : '$open$inside';
    if (role is NamedChildRole) {
      final cut = described.offset - start;
      final lead = inList ? '$before$note$inside' : '$before$note$inside$slot';
      return (
        edits: [
          SourceEdit(start, cut, ''),
          SourceEdit(widget.offset, 0, lead),
          SourceEdit(widget.end, 0, close),
        ],
        wrapperAfter: widget.offset - cut,
        widgetAfter: widget.offset - cut + lead.length,
      );
    }
    return (
      edits: [
        SourceEdit(start, 0, before),
        if (!inList) SourceEdit(widget.offset, 0, slot),
        SourceEdit(widget.end, 0, close),
      ],
      wrapperAfter: start,
      widgetAfter: widget.offset + before.length + (inList ? 0 : slot.length),
    );
  }

  final multiline = ctx.textOf(widget).contains(ctx.eol);
  final lead = multiline ? '$open$slot${ctx.eol}$base    ' : '$open$slot';
  final trail = multiline ? '${inList ? ',' : ''}${ctx.eol}$base  $close' : close;
  return (
    edits: [SourceEdit(widget.offset, 0, lead), SourceEdit(widget.end, 0, trail)],
    wrapperAfter: widget.offset,
    widgetAfter: widget.offset + lead.length,
  );
}

/// Inserts [op.template] into [parent]'s `children:` list where [op] says, or
/// a FAB / NavigationBar into a Scaffold's slot.
({List<SourceEdit> edits, int focusOffsetAfter}) insertWidget(
  InstanceCreationExpression parent,
  String parentName,
  InsertWidget op,
  CompilationUnit unit,
  EditContext ctx,
) {
  _checkInsertTemplate(parent, parentName, op.template, unit);
  if (parentName == 'Scaffold') {
    final snippet = standardSnippetForScaffold(op.template, parent);
    return insertScaffoldSlot(parent, standardTemplates[op.template]!.slot!, snippet, ctx);
  }
  final (:list, :index) = childrenListFor(parent, parentName, op, ctx);
  final snippet = standardTemplates.containsKey(op.template)
      ? standardSnippetForList(op.template, parentName, parent, list)
      : _insertSnippet(op.template);
  final insertion = insertIntoList(list, index, reindentSnippet(snippet, list, index, ctx), ctx);
  return (edits: [insertion.edit], focusOffsetAfter: insertion.focus);
}

/// [parent]'s `children: [...]` literal and the entry index [op] inserts at.
/// `for`, `if` and spread entries each count as one entry, whatever they show.
({ListLiteral list, int index}) childrenListFor(
  InstanceCreationExpression parent,
  String parentName,
  InsertWidget op,
  EditContext ctx,
) {
  final list = childrenLiteral(parent, parentName, ctx, 'Add the widget in the code.');
  final index = switch (op.placement) {
    final placement? => placementGap(list, placement, parentName, ctx),
    null => op.index,
  };
  if (index > list.elements.length) {
    throw EngineException(
      ErrorCode.invalidOperation,
      'The $parentName on screen no longer matches the code. Press Refresh, then try again.',
    );
  }
  return (list: list, index: index);
}

/// [parent]'s `children: [...]` literal, refused with [next] (what to do
/// instead) when there is none. Mirrored by `noListReason` in
/// packages/protocol/src/children.ts.
ListLiteral childrenLiteral(
  InstanceCreationExpression parent,
  String parentName,
  EditContext ctx,
  String next,
) {
  final arg = findNamedArgument(parent.argumentList, 'children');
  if (arg == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This $parentName has no list of widgets in the code. $next',
    );
  }
  final list = arg.argumentExpression;
  if (list is! ListLiteral) {
    throw EngineException(
      ErrorCode.nonLiteralValue,
      'The widgets in this $parentName come from `${ctx.textOf(list)}`, not from a list written here. $next',
    );
  }
  return list;
}

/// Re-indents a multi-line [snippet] (`\n`, relative two-space indents) for
/// an entry at [index] of [list], in the file's line ending.
String reindentSnippet(String snippet, ListLiteral list, int index, EditContext ctx) {
  if (!snippet.contains('\n')) return snippet;
  return snippet.replaceAll('\n', '${ctx.eol}${entryIndent(list, index, ctx)}');
}

/// Indentation of the line a new entry at [index] of [list] starts on.
String entryIndent(ListLiteral list, int index, EditContext ctx) {
  final multiline = ctx.content
      .substring(list.leftBracket.offset, list.rightBracket.end)
      .contains(ctx.eol);
  String indent;
  if (!multiline) {
    indent = lineIndentOf(ctx.content, list.offset);
  } else if (list.elements.isEmpty) {
    indent = '${lineIndentOf(ctx.content, list.leftBracket.offset)}  ';
  } else {
    final ref = list.elements[index >= list.elements.length ? list.elements.length - 1 : index];
    indent = lineIndentOf(ctx.content, entryStart(ref, ctx));
  }
  return indent;
}

/// Adds `[slot]: [snippet]` to a Scaffold, refusing when the slot is taken.
({List<SourceEdit> edits, int focusOffsetAfter}) insertScaffoldSlot(
  InstanceCreationExpression scaffold,
  String slot,
  String snippet,
  EditContext ctx,
) {
  if (scaffold.constructorName.name != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This Scaffold is made in a special way (`Scaffold.${scaffold.constructorName.name!.name}`). Add this in the code.',
    );
  }
  final existing = findNamedArgument(scaffold.argumentList, slot);
  if (existing != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This Scaffold already has a ${slot == 'floatingActionButton' ? 'floating button' : 'bottom bar'} (`${ctx.textOf(existing.argumentExpression).split('\n').first.trim()}`), and there is room for one. Change that one in the code.',
    );
  }
  final args = scaffold.argumentList.arguments;
  final indent = args.isEmpty
      ? '${lineIndentOf(ctx.content, scaffold.offset)}  '
      : lineIndentOf(ctx.content, entryStart(args.last, ctx));
  final text = '$slot: ${snippet.replaceAll('\n', '${ctx.eol}$indent')}';
  final edit = insertNamedArgument(scaffold.argumentList, text, ctx);
  final focus = edit.offset + edit.replacement.indexOf(text) + slot.length + 2;
  return (edits: [edit], focusOffsetAfter: focus);
}

/// Removes [argument] with its separator and its own comments.
SourceEdit removeArgument(NamedArgument argument, EditContext ctx) {
  final list = argument.parent as ArgumentList;
  return _removeEntry(list.arguments, list.arguments.indexOf(argument), list.leftParenthesis.end, list.rightParenthesis.offset, ctx);
}

/// Removes one entry with its separator and its own comments. A comment at the
/// end of a neighbour's line stays.
SourceEdit removeListEntry(ListLiteral list, int index, EditContext ctx) {
  if (index < 0 || index >= list.elements.length) {
    throw const EngineException(
      ErrorCode.invalidOperation,
      'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.',
    );
  }
  return _removeEntry(list.elements, index, list.leftBracket.end, list.rightBracket.offset, ctx);
}

/// Removes several entries of [list] at once, as [removeListEntry] does one.
List<SourceEdit> removeListEntries(ListLiteral list, Set<int> indexes, EditContext ctx) {
  final edits = <SourceEdit>[];
  final sorted = indexes.toList()..sort();
  for (var i = 0; i < sorted.length;) {
    var j = i;
    while (j + 1 < sorted.length && sorted[j + 1] == sorted[j] + 1) {
      j++;
    }
    edits.add(_removeRun(list.elements, sorted[i], sorted[j], list.leftBracket.end, list.rightBracket.offset, ctx));
    i = j + 1;
  }
  return edits;
}

/// Removes [elements]`[index]` from between brackets, whose inside is `from..to`.
SourceEdit _removeEntry(List<AstNode> elements, int index, int from, int to, EditContext ctx) =>
    _removeRun(elements, index, index, from, to, ctx);

/// Removes the entries [first] to [last], which are next to each other.
SourceEdit _removeRun(List<AstNode> elements, int first, int last, int from, int to, EditContext ctx) {
  final entry = elements[last];
  final start = entryStart(elements[first], ctx);
  final tail = entryTail(entry, ctx);
  if (last < elements.length - 1) {
    return SourceEdit(start, entryStart(elements[last + 1], ctx) - start, '');
  }
  if (first == 0) {
    // Nothing else between the brackets: leave `[]`, not an empty line.
    if (ctx.content.substring(from, start).trim().isEmpty && ctx.content.substring(tail.end, to).trim().isEmpty) {
      return SourceEdit(from, to - from, '');
    }
    return SourceEdit(start, tail.end - start, '');
  }
  final previous = elements[first - 1];
  final previousTail = entryTail(previous, ctx);
  if (previousTail.hasComment || tail.hasComment) {
    return SourceEdit(previousTail.end, tail.end - previousTail.end, '');
  }
  // Last entry: remove the separator after the previous entry through this one.
  return SourceEdit(previous.end, entry.end - previous.end, '');
}

/// Adds [snippet] as entry [index]. [comment] (` // note`) goes at the end of
/// its line, after the comma; refused in a list written on one line.
({SourceEdit edit, int focus}) insertIntoList(
  ListLiteral list,
  int index,
  String snippet,
  EditContext ctx, {
  String comment = '',
}) {
  final elements = list.elements;
  final multiline = ctx.content
      .substring(list.leftBracket.offset, list.rightBracket.end)
      .contains(ctx.eol);
  ({SourceEdit edit, int focus}) result(int offset, int length, String before, String after) =>
      (edit: SourceEdit(offset, length, '$before$snippet$after'), focus: offset + before.length);
  void needsOwnLine() {
    if (comment.isEmpty) return;
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The comment after this widget (`${comment.trim()}`) can\'t go into a list written on one line. '
      'Move the comment to its own line above the widget, then try again.',
    );
  }

  if (elements.isEmpty) {
    if (multiline) {
      final base = ctx.lineIndentAt(list.leftBracket.offset) ?? '';
      return result(list.leftBracket.end, 0, '${ctx.eol}$base  ', ',$comment${ctx.eol}$base');
    }
    needsOwnLine();
    return result(list.leftBracket.end, 0, '', '');
  }

  if (index >= elements.length) {
    final last = elements.last;
    final indent = ctx.lineIndentAt(entryStart(last, ctx));
    if (multiline && indent != null) {
      final tail = entryTail(last, ctx);
      if (!tail.hasComment && comment.isEmpty) return result(last.end, 0, ',${ctx.eol}$indent', '');
      if (tail.hasComma) return result(tail.end, 0, '${ctx.eol}$indent', ',$comment');
      final kept = ctx.content.substring(last.end, tail.end);
      return result(last.end, kept.length, ',$kept${ctx.eol}$indent', comment);
    }
    needsOwnLine();
    return result(last.end, 0, ', ', '');
  }

  final at = entryStart(elements[index], ctx);
  final indent = ctx.lineIndentAt(at);
  if (multiline && indent != null) return result(at, 0, '', ',$comment${ctx.eol}$indent');
  needsOwnLine();
  return result(at, 0, '', ', ');
}

void _checkWrapContext(InstanceCreationExpression widget, String wrapper) {
  if (wrapper == 'Expanded' || wrapper == 'Flexible') {
    if (!_ancestorNamed(widget, _flexParents)) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        '$wrapper only works directly inside a Row, Column or Flex. Wrap this widget in a Row or Column first.',
      );
    }
  }
  if (wrapper == 'Positioned' && !_ancestorNamed(widget, _stackParents)) {
    throw const EngineException(
      ErrorCode.unsupportedOperation,
      'Positioned only works directly inside a Stack. Wrap this widget in a Stack first.',
    );
  }
}

void _checkInsertTemplate(
  InstanceCreationExpression parent,
  String parentName,
  String template,
  CompilationUnit unit,
) {
  if (!_materialTemplates.contains(template) &&
      !standardTemplates.containsKey(template) &&
      template != InsertWidget.component) {
    throw EngineException(
      ErrorCode.invalidOperation,
      'Widgetloom has no $template to insert. Pick another widget from the list.',
    );
  }
  if (template == 'Spacer' && !{'Row', 'Column', 'Flex'}.contains(parentName)) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'A Spacer only works inside a Row, Column or Flex, not in a $parentName. Insert a SizedBox instead.',
    );
  }
  if (!hasMaterialImport(unit)) {
    throw const EngineException(
      ErrorCode.unsupportedOperation,
      'This file doesn\'t use Flutter\'s material widgets. Import `package:flutter/material.dart` at the top of the file first.',
    );
  }
}

bool _ancestorNamed(AstNode node, Set<String> names) {
  for (AstNode? n = node.parent; n != null; n = n.parent) {
    if (n is InstanceCreationExpression) {
      final type = FlutterType.ofExpression(n);
      return type != null && names.contains(type.name);
    }
  }
  return false;
}

/// Palette templates (and `Icons.*`) need this import; inserts refuse without it.
bool hasMaterialImport(CompilationUnit unit) {
  for (final d in unit.directives) {
    if (d is ImportDirective) {
      final uri = d.uri.stringValue;
      if (uri == 'package:flutter/material.dart') return true;
    }
  }
  return false;
}

/// `wrapper(args, child: inner)`, multi-line when [inner] is.
String wrapSourceWith(String wrapper, String args, String inner, String indent, String eol) {
  final body = inner.contains(eol) ? '$eol$indent  $inner$eol$indent' : inner;
  return '$wrapper($args${args.isEmpty ? '' : ', '}child: $body)';
}

/// What [wrapper] is written with around a widget: its arguments, and whether
/// the widget goes into a `children:` list. The insert palette shows the same
/// code (`wrapCode` in apps/visual-editor/src/insertion/catalog.ts); a test
/// compares them.
({String args, bool inList}) _wrapperShape(String wrapper) => switch (wrapper) {
      'Padding' => (args: 'padding: const EdgeInsets.all(8)', inList: false),
      'Align' => (args: 'alignment: Alignment.center', inList: false),
      'Center' || 'SizedBox' || 'Container' || 'Expanded' || 'Flexible' || 'Positioned' || 'SingleChildScrollView' =>
        (args: '', inList: false),
      'Row' || 'Column' || 'Stack' => (args: '', inList: true),
      _ => throw EngineException(
          ErrorCode.invalidOperation,
          'Widgetloom can\'t wrap a widget in $wrapper. Pick another one from the list.',
        ),
    };

String _insertSnippet(String template) => switch (template) {
      'Text' => "Text('New text')",
      'SizedBoxHeight' => 'SizedBox(height: 16)',
      'SizedBoxWidth' => 'SizedBox(width: 16)',
      'Divider' => 'Divider()',
      'Icon' => 'Icon(Icons.circle)',
      'Placeholder' => 'Placeholder()',
      'Spacer' => 'Spacer()',
      'Container' => 'Container(width: 48, height: 48, color: Colors.grey)',
      _ => throw EngineException(
          ErrorCode.invalidOperation,
          'Widgetloom has no $template to insert. Pick another widget from the list.',
        ),
    };
