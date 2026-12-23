import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/source/line_info.dart';

import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';

/// What one entry of a `children: [...]` list is.
///
/// [widget] is a constructor call: exactly one widget, whose location Flutter
/// reports. [expression] is any other plain expression (`_header()`, `body`,
/// `a ? b : c`): one widget, possibly built elsewhere. The others are blocks:
/// they make any number of widgets, none included, and are never split.
abstract final class EntryKind {
  static const widget = 'widget';
  static const expression = 'expression';
  static const forLoop = 'for';
  static const ifElse = 'if';
  static const spread = 'spread';

  /// `?maybe`: one widget or none.
  static const nullable = 'nullable';

  static String of(CollectionElement e) => switch (e) {
        InstanceCreationExpression() => widget,
        Expression() => expression,
        ForElement() => forLoop,
        IfElement() => ifElse,
        SpreadElement() => spread,
        _ => nullable,
      };

  static bool isBlock(String kind) => kind != widget && kind != expression;
}

/// [local]: every widget the entry can make is a constructor call written in
/// it, so a child built elsewhere is not one of its own.
typedef ListEntry = ({int start, int end, String kind, bool local});

bool _isLocal(CollectionElement e) => switch (e) {
      InstanceCreationExpression() => true,
      ForElement(:final body) => _isLocal(body),
      IfElement(:final thenElement, :final elseElement) =>
        _isLocal(thenElement) && (elseElement == null || _isLocal(elseElement)),
      SpreadElement(expression: ListLiteral(:final elements)) => elements.every(_isLocal),
      _ => false,
    };

List<ListEntry> entriesOf(ListLiteral list) => [
      for (final e in list.elements) (start: e.offset, end: e.end, kind: EntryKind.of(e), local: _isLocal(e)),
    ];

/// Which entry made each on-screen child, given the offsets of their
/// constructors ([children], in screen order; null when it is in another file
/// or unknown). Null for a child whose entry cannot be told for certain.
/// Returns null when the children contradict the list, so nothing is known.
///
/// A list never shows more than its entries make, but it may show less: a
/// `for` can be empty, an `if` false, and a lazy ListView only builds what is
/// near the viewport. So a position on screen is never taken as a position in
/// the source. The children on screen are only assumed to be next to each other.
///
/// Mirrored by `mapChildren` in packages/protocol/src/children.ts; both are
/// tested against test/fixtures/child_lists.json.
List<int?>? mapChildrenToEntries(List<ListEntry> entries, List<int?> children) {
  final at = <int?>[
    for (final c in children)
      switch (c == null ? -1 : entries.indexWhere((e) => c >= e.start && c < e.end)) {
        -1 => null,
        final k => k,
      },
  ];
  var last = -1;
  for (final k in at) {
    if (k == null) continue;
    if (k < last || (k == last && entries[k].kind == EntryKind.widget)) return null;
    last = k;
  }

  bool isBlock(int k) => EntryKind.isBlock(entries[k].kind);
  bool isWidget(int k) => entries[k].kind == EntryKind.widget;
  var i = 0;
  while (i < at.length) {
    if (at[i] != null) {
      i++;
      continue;
    }
    // A run of children built outside the list, between two known entries.
    var end = i;
    while (end < at.length && at[end] == null) {
      end++;
    }
    final lo = i == 0 ? -1 : at[i - 1]!;
    final hi = end == at.length ? entries.length : at[end]!;
    if (lo == hi) {
      at.fillRange(i, end, lo);
    } else {
      final between = [for (var k = lo + 1; k < hi; k++) k];
      final owners = [
        if (lo >= 0 && isBlock(lo) && !entries[lo].local) lo,
        for (final k in between)
          if (!entries[k].local) k,
        if (hi < entries.length && isBlock(hi) && !entries[hi].local) hi,
      ];
      if (owners.length == 1) {
        final owner = owners.single;
        // A constructor call between a known child and the owner would be on screen.
        final skipped = between.any((k) => isWidget(k) && ((lo >= 0 && k < owner) || (hi < entries.length && k > owner)));
        if (!skipped && (isBlock(owner) || end - i == 1)) at.fillRange(i, end, owner);
      } else if (owners.length == end - i && !between.any(isWidget) && !owners.any(isBlock)) {
        for (var n = 0; n < owners.length; n++) {
          at[i + n] = owners[n];
        }
      }
    }
    i = end;
  }
  return at;
}

/// The entry index a new entry gets for [placement]: every entry from there
/// on comes after it. Refused when the neighbour's entry cannot be told.
int placementGap(ListLiteral list, ListPlacement placement, String parentName, EditContext ctx) {
  if (placement.side == ListPlacement.end) return list.elements.length;
  final entries = entriesOf(list);
  final mapped = mapChildrenToEntries(entries, [
    for (final c in placement.children) c == null ? null : _offsetAt(ctx.lineInfo, c.line, c.column),
  ]);
  if (mapped == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The $parentName on screen no longer matches the code. Restart the app, then try again.',
    );
  }
  final entry = mapped[placement.child!];
  if (entry == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The widget next to this spot is built in another part of the code, so its place in this $parentName is not known. '
      'Pick a spot next to a different widget.',
    );
  }
  return placement.side == ListPlacement.before ? entry : entry + 1;
}

int? _offsetAt(LineInfo lineInfo, int line, int column) =>
    line < 1 || line > lineInfo.lineCount ? null : lineInfo.getOffsetOfLine(line - 1) + column - 1;

/// The kind of the block [widget] is written in, when it is not an entry of
/// its own; null when no block of its list is around it.
String? blockAround(AstNode widget) {
  for (AstNode node = widget; node.parent != null; node = node.parent!) {
    final parent = node.parent!;
    if (parent is ListLiteral && node is CollectionElement && node is! Expression) return EntryKind.of(node);
    if (parent is InstanceCreationExpression || parent is FunctionExpression || parent is Declaration) return null;
  }
  return null;
}

/// Why a widget written in a block of [kind] cannot be moved by itself.
/// Mirrored by `blockItemReason` in packages/protocol/src/children.ts.
String blockItemReason(String widgetName, String kind) => switch (kind) {
      EntryKind.forLoop =>
        'A `for` loop makes this $widgetName, so it can\'t be moved by itself. Move the widgets around it instead.',
      EntryKind.ifElse =>
        'An `if` in the code decides whether this $widgetName shows, so it can\'t be moved by itself. Move the widgets around it instead.',
      EntryKind.spread =>
        'This $widgetName comes from a group of widgets (`...`) in the code, so it can\'t be moved by itself. Move the widgets around it instead.',
      _ =>
        'This $widgetName is optional (`?`) in the code, so it can\'t be moved by itself. Move the widgets around it instead.',
    };

/// Every `children:` argument of [unit], as the editor needs it to know
/// before confirming what can go where: the constructor's header (which
/// Flutter's `creationLocation` points into) and each entry's range and kind,
/// or the expression when `children:` is not a list written there.
/// Ranges are `[line, column, endLine, endColumn]`, 1-based, end exclusive.
List<Map<String, Object?>> childLists(CompilationUnit unit, EditContext ctx) {
  final visitor = _ChildListCollector(ctx);
  unit.accept(visitor);
  return visitor.lists;
}

class _ChildListCollector extends RecursiveAstVisitor<void> {
  _ChildListCollector(this.ctx);

  final EditContext ctx;
  final lists = <Map<String, Object?>>[];

  List<int> _range(int start, int end) {
    final a = ctx.lineInfo.getLocation(start);
    final b = ctx.lineInfo.getLocation(end);
    return [a.lineNumber, a.columnNumber, b.lineNumber, b.columnNumber];
  }

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    final value = findNamedArgument(node.argumentList, 'children')?.argumentExpression;
    if (value != null) {
      lists.add({
        'at': _range(node.offset, node.constructorName.end),
        if (value is ListLiteral)
          'entries': [
            for (final e in entriesOf(value)) {'kind': e.kind, 'at': _range(e.start, e.end), if (e.local && EntryKind.isBlock(e.kind)) 'local': true},
          ]
        else
          'expression': _short(ctx.textOf(value)),
      });
    }
    super.visitInstanceCreationExpression(node);
  }
}

String _short(String text) {
  final line = text.split(RegExp(r'\r?\n')).first.trim();
  return line.length <= 40 ? line : '${line.substring(0, 39)}…';
}
