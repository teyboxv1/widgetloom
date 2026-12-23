import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'insert_templates.dart' show lineIndentOf;
import 'structure.dart';

/// The entries [widgets] are in the one `children: [...]` list that holds all
/// of them, or a refusal: edits of several widgets are for neighbours in the
/// source, not for whatever happens to be on screen together (UX-027).
({ListLiteral list, List<int> indexes, InstanceCreationExpression parent}) _entriesOf(List<InstanceCreationExpression> widgets) {
  ListLiteral? list;
  InstanceCreationExpression? parent;
  final indexes = <int>{};
  for (final widget in widgets) {
    final name = FlutterType.ofExpression(widget)?.name ?? 'widget';
    final role = roleOf(widget);
    // The entry itself: in `wide ? Text('a') : Text('b')` it is only a part of one.
    if (role is! ListChildRole || !identical(role.list.elements[role.index], widget)) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        'One of these widgets (the $name) is not simply written in a list: it is a single child, or an `if`, a `for` or other code makes it. Change it on its own, or in the code.',
      );
    }
    if (list != null && !identical(list, role.list)) {
      throw const EngineException(
        ErrorCode.unsupportedOperation,
        'These widgets are in different lists in the code, so they can\'t be changed together. Change them one at a time.',
      );
    }
    list = role.list;
    parent = role.parent;
    if (!indexes.add(role.index)) {
      throw const EngineException(
        ErrorCode.unsupportedOperation,
        'Two of these widgets come from the same place in the code, so changing them would change others too. Select one of them.',
      );
    }
  }
  return (list: list!, indexes: indexes.toList()..sort(), parent: parent!);
}

/// Deletes all [widgets], which are entries of one list.
({List<SourceEdit> edits, int focusOffsetAfter}) deleteWidgets(List<InstanceCreationExpression> widgets, EditContext ctx) {
  final (:list, :indexes, :parent) = _entriesOf(widgets);
  return (edits: removeListEntries(list, indexes.toSet(), ctx), focusOffsetAfter: parent.offset);
}

/// Widgets that only mean something directly inside a certain parent.
const _bound = {'Expanded', 'Flexible', 'Spacer', 'Positioned'};

/// Puts [widgets], entries of one list with nothing between them, into one new
/// Row, Column or Stack. Their text stays, with the comments above and beside them.
({List<SourceEdit> edits, int focusOffsetAfter}) wrapWidgets(List<InstanceCreationExpression> widgets, WrapWidgets op, EditContext ctx) {
  final (:list, :indexes, :parent) = _entriesOf(widgets);
  if (indexes.last - indexes.first != indexes.length - 1) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'There is something between these widgets that is not selected, so they can\'t go into one ${op.wrapper}. Select it too, or move them next to each other first.',
    );
  }
  for (final widget in widgets) {
    final name = FlutterType.ofExpression(widget)?.name;
    if (!_bound.contains(name) || (name == 'Positioned' && op.wrapper == 'Stack')) continue;
    final around = FlutterType.ofExpression(parent)?.name ?? 'widget';
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The $name among these widgets works with the $around around it, and would not do the same inside a new ${op.wrapper}. Leave it out, or change it in the code.',
    );
  }

  final first = list.elements[indexes.first];
  final last = list.elements[indexes.last];
  final start = entryStart(first, ctx);
  final tail = entryTail(last, ctx);
  final open = '${op.wrapper}(children: [';
  final multiline = ctx.content.substring(start, tail.end).contains(ctx.eol);
  final indent = lineIndentOf(ctx.content, start);
  final lead = multiline ? '$open${ctx.eol}$indent  ' : open;
  final close = multiline ? '${ctx.eol}$indent])' : '])';
  return (
    edits: [
      SourceEdit(start, 0, lead),
      // A comment beside the last one stays beside it, inside the new list.
      if (tail.hasComment)
        SourceEdit(tail.end, 0, '${ctx.eol}$indent])${tail.hasComma ? ',' : ''}')
      else
        SourceEdit(last.end, 0, multiline ? ',$close' : close),
    ],
    focusOffsetAfter: start,
  );
}
