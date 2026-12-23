import 'dart:math' as math;

import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../mapping/locator.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'list_entries.dart';
import 'structure.dart';

/// Moves the entry of [parent]'s `children: [...]` literal that starts at
/// [childOffset] to where [op] says.
///
/// Each entry keeps its text, including comments on their own lines above it
/// and one at the end of its line; separators, indentation and trailing
/// commas stay where they are. `for`, `if` and spread entries are passed as
/// a whole and never changed.
/// Returns the edits and the child's offset in the edited content.
({List<SourceEdit> edits, int childOffsetAfter}) reorderChild(
  InstanceCreationExpression parent,
  String parentName,
  CompilationUnit unit,
  int childOffset,
  ReorderChild op,
  EditContext ctx,
) {
  final list = childrenLiteral(parent, parentName, ctx, 'Change the order in the code.');
  final elements = list.elements;

  final child = WidgetLocator.run(unit, childOffset).creation;
  final from = child == null ? -1 : elements.indexOf(child);
  if (from < 0) {
    final name = child?.constructorName.type.name.lexeme ?? 'widget';
    final block = child == null ? null : blockAround(child);
    throw EngineException(
      ErrorCode.unsupportedOperation,
      block != null
          ? blockItemReason(name, block)
          : 'This $name is not written directly in the $parentName\'s list (another widget or a helper is around it). '
              'Change the order in the code.',
    );
  }
  final int to;
  if (op.placement case final placement?) {
    final gap = placementGap(list, placement, parentName, ctx);
    to = gap > from ? gap - 1 : gap;
  } else {
    to = op.targetIndex;
  }
  if (to >= elements.length) {
    throw EngineException(
      ErrorCode.invalidOperation,
      'The $parentName on screen no longer matches the code. Press Refresh, then try again.',
    );
  }
  if (to == from) return (edits: const [], childOffsetAfter: childOffset);

  final starts = [for (final e in elements) entryStart(e, ctx)];
  final ends = [for (final e in elements) e.end];
  final tails = [for (final e in elements) entryTail(e, ctx)];
  final lo = math.min(from, to);
  final hi = math.max(from, to);
  final commented = [for (var k = lo; k <= hi; k++) k].any((k) => tails[k].hasComment);
  final separators = {for (var k = lo; k < hi; k++) ctx.content.substring(ends[k], starts[k + 1])};

  // Usual case: cut the entry and its separator, and put both in the new
  // place. The entries it passes are not touched.
  if (!commented && separators.length == 1) {
    final separator = separators.single;
    final text = ctx.content.substring(starts[from], ends[from]);
    if (to > from) {
      final cut = starts[from + 1] - starts[from];
      return (
        edits: [SourceEdit(starts[from], cut, ''), SourceEdit(ends[to], 0, '$separator$text')],
        childOffsetAfter: ends[to] - cut + separator.length + childOffset - starts[from],
      );
    }
    return (
      edits: [
        SourceEdit(starts[to], 0, '$text$separator'),
        SourceEdit(ends[from - 1], ends[from] - ends[from - 1], ''),
      ],
      childOffsetAfter: starts[to] + childOffset - starts[from],
    );
  }

  if (commented && [for (var k = lo; k <= hi; k++) k].any((k) => !tails[k].endsLine)) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'A comment in this $parentName\'s list shares a line with several widgets, so it is not clear which one it belongs to. '
      'Put each widget on its own line in the code, then try again.',
    );
  }

  // Otherwise each place keeps its separator (blank lines, own spacing) and
  // the texts change places, with the comments at the end of their lines.
  final order = [for (var k = 0; k < elements.length; k++) k]
    ..removeAt(from)
    ..insert(to, from);
  final edits = <SourceEdit>[];
  var delta = 0;
  var childAfter = childOffset;
  void replace(int start, int end, String text) {
    if (ctx.content.substring(start, end) == text) return;
    edits.add(SourceEdit(start, end - start, text));
    delta += text.length - (end - start);
  }

  for (var k = lo; k <= hi; k++) {
    final source = order[k];
    if (k == to) childAfter = starts[k] + delta + childOffset - starts[from];
    replace(starts[k], ends[k], ctx.content.substring(starts[source], ends[source]));
    if (commented) replace(tails[k].start, tails[k].end, ctx.content.substring(tails[source].start, tails[source].end));
  }
  return (edits: edits, childOffsetAfter: childAfter);
}
