import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'list_entries.dart';
import 'structure.dart' show removeListEntries;

/// Empty `SizedBox`es between the widgets of a Row or Column, which make a
/// distance the way `spacing:` does (UX-021).
///
/// A spacer is `SizedBox(height: 8)` in a Column or `SizedBox(width: 8)` in a
/// Row, with that one written number and nothing else. `Spacer`, `Expanded`
/// and `Divider` are widgets like any other: they are not a fixed distance.
///
/// Setting the gap to N removes the spacers between the widgets and writes
/// `spacing: N`, so the distance seen is N. Whatever else that changes is
/// told in [Spacers.changes], and is shown for review before it is written.
class Spacers {
  Spacers._(this._host, this._list, this._ctx, this.count, this.refusal, this._leading, this._trailing, this.distances, this._between, this._blocks, this._own);

  final InstanceCreationExpression _host;
  final ListLiteral _list;
  final EditContext _ctx;

  /// Every spacer found, also those that stop the gap from being set.
  final int count;

  /// Why the gap can't replace the spacers.
  final String? refusal;

  /// Entries of [_list] that are spacers before the first and after the last widget.
  final List<int> _leading;
  final List<int> _trailing;

  /// The spacers between two widgets.
  final List<int> _between;

  /// What is seen between each two neighbours, the gap that is there already included.
  final List<double> distances;

  /// The kinds of entries that make any number of widgets.
  final Set<String> _blocks;

  /// `spacing:` as it is now.
  final double _own;

  bool get even => distances.toSet().length <= 1;

  /// The gap that keeps the most distances as they are.
  double get value {
    final counts = <double, int>{};
    for (final d in distances) {
      if (d > 0) counts[d] = (counts[d] ?? 0) + 1;
    }
    var best = 0.0;
    for (final e in counts.entries) {
      if (best == 0 || e.value > counts[best]!) best = e.key;
    }
    return best;
  }

  double _edge(List<int> run) => run.fold(0.0, (sum, i) => sum + _sizeOf(_list.elements[i], _ctx)!) + _own * run.length;

  /// What an edge spacer has to be so that the distance stays, or null when it goes.
  double? _edgeAfter(double seen, double gap) => seen >= gap ? seen - gap : seen >= gap / 2 ? 0 : null;

  /// Every distance that is not simply "[gap] between the widgets", in whole sentences.
  List<String> changes(double gap) {
    final n = formatNumber(gap);
    final out = <String>[];
    if (!even) {
      out.add('The distances are ${_listed(distances)} now. All of them become $n.');
    }
    if (_blocks.contains(EntryKind.forLoop) || _blocks.contains(EntryKind.spread)) {
      out.add('Widgets that a `for` or a group (`...`) makes get $n between them too.');
    }
    if (_blocks.contains(EntryKind.ifElse) || _blocks.contains(EntryKind.nullable)) {
      out.add('Where an `if` or a `?` leaves a widget out, the distance is $n, not that of the spacers on both sides.');
    }
    for (final (run, where) in [(_leading, 'start'), (_trailing, 'end')]) {
      if (run.isEmpty) continue;
      final seen = _edge(run);
      final after = _edgeAfter(seen, gap);
      if (after == null) {
        out.add('The space of ${formatNumber(seen)} at the $where goes away. Set it as padding if you want to keep it.');
      } else if (after + gap != seen) {
        out.add('The space at the $where changes from ${formatNumber(seen)} to ${formatNumber(after + gap)}.');
      }
    }
    final main = findNamedArgument(_host.argumentList, 'mainAxisAlignment')?.argumentExpression;
    if (main != null) {
      final name = switch (main) {
        PrefixedIdentifier() => main.identifier.name,
        DotShorthandPropertyAccess() => main.propertyName.name,
        _ => null,
      };
      final same = _leading.isEmpty && _trailing.isEmpty && even && _between.length == distances.length;
      if (!(const {'start', 'center', 'end'}.contains(name) || (name == 'spaceBetween' && same))) {
        out.add('The free space is shared out between the widgets, and fewer of them share it now, so distances can change more than that.');
      }
    }
    if ([..._between, ..._leading, ..._trailing].any((i) => _removed(i, gap) && _hasComment(i))) {
      out.add('A comment written at a spacer goes with it.');
    }
    return out;
  }

  bool _removed(int i, double gap) {
    if (_between.contains(i)) return true;
    final run = _leading.contains(i) ? _leading : _trailing;
    return run.first != i || _edgeAfter(_edge(run), gap) == null;
  }

  bool _hasComment(int i) {
    final e = _list.elements[i];
    return ownLineComments(e, _ctx).isNotEmpty || entryTail(e, _ctx).hasComment;
  }

  /// Takes the spacers out and keeps the space at the edges. `spacing:` itself is the caller's.
  List<SourceEdit> edits(double gap) {
    if (refusal case final reason?) throw EngineException(ErrorCode.unsupportedOperation, reason);
    final all = [..._leading, ..._between, ..._trailing];
    return [
      ...removeListEntries(_list, {for (final i in all) if (_removed(i, gap)) i}, _ctx),
      for (final run in [_leading, _trailing])
        if (run.isNotEmpty)
          if (_edgeAfter(_edge(run), gap) case final size?)
            ?replaceNumber((_list.elements[run.first] as InstanceCreationExpression).argumentList.arguments.single.argumentExpression, size, _ctx),
    ];
  }

  Map<String, Object?> toJson() => {
        'count': count,
        'distances': distances,
        if (refusal != null) 'refusal': refusal else ...{'value': value, 'changes': changes(value)},
      };
}

String _listed(List<double> values) {
  final shown = values.length > 8 ? values.take(8) : values;
  final texts = [for (final v in shown) formatNumber(v)];
  if (values.length > 8) return '${texts.join(', ')} and more';
  return texts.length < 2 ? texts.join() : '${texts.take(texts.length - 1).join(', ')} and ${texts.last}';
}

/// The size of [e] along the axis, when it is a spacer; null for anything else.
double? _sizeOf(CollectionElement e, EditContext ctx) {
  final args = e is InstanceCreationExpression ? e.argumentList.arguments : null;
  if (args == null || args.length != 1) return null;
  return switch (args.single.argumentExpression) {
    IntegerLiteral(:final value?) => value.toDouble(),
    DoubleLiteral(:final value) => value,
    _ => null,
  };
}

/// An empty SizedBox that has a size along [axis] (`height` in a Column).
bool _takesRoom(CollectionElement e, String axis) =>
    e is InstanceCreationExpression &&
    FlutterType.expressionIs(e, {'SizedBox'}) &&
    findNamedArgument(e.argumentList, 'child') == null &&
    (findNamedArgument(e.argumentList, axis) != null || const {'square', 'fromSize'}.contains(e.constructorName.name?.name));

bool _isSpacer(CollectionElement e, String axis, EditContext ctx) =>
    _takesRoom(e, axis) &&
    (e as InstanceCreationExpression).constructorName.name == null &&
    findNamedArgument(e.argumentList, axis) != null &&
    _sizeOf(e, ctx) != null;

int _roomInside(CollectionElement e, String axis) => switch (e) {
      IfElement(:final thenElement, :final elseElement) => _roomInside(thenElement, axis) + (elseElement == null ? 0 : _roomInside(elseElement, axis)),
      ForElement(:final body) => _roomInside(body, axis),
      SpreadElement(expression: ListLiteral(:final elements)) => elements.fold(0, (n, x) => n + _roomInside(x, axis)),
      _ => _takesRoom(e, axis) ? 1 : 0,
    };

/// The spacers in the children of the Row or Column [widget]; null when there
/// are none, or its children are not a list written there.
Spacers? spacersOf(InstanceCreationExpression widget, String name, EditContext ctx) {
  final axis = name == 'Column' ? 'height' : 'width';
  final list = findNamedArgument(widget.argumentList, 'children')?.argumentExpression;
  if (list is! ListLiteral) return null;
  final spacing = findNamedArgument(widget.argumentList, 'spacing')?.argumentExpression;
  final own = switch (spacing) {
    IntegerLiteral(:final value?) => value.toDouble(),
    DoubleLiteral(:final value) => value,
    _ => 0.0,
  };

  final elements = list.elements;
  var count = 0;
  String? refusal;
  final blocks = <String>{};
  final widgets = <int>[];
  for (final (i, e) in elements.indexed) {
    if (_isSpacer(e, axis, ctx)) {
      count++;
      continue;
    }
    widgets.add(i);
    final kind = EntryKind.of(e);
    if (EntryKind.isBlock(kind)) blocks.add(kind);
    final room = _roomInside(e, axis);
    if (room == 0) continue;
    count += room;
    refusal ??= e is Expression
        ? 'The size of a spacer in this $name is not a plain number (`${ctx.textOf(e)}`), and a gap would be added to it. Change the spacers in the code.'
        : 'Some spacers of this $name are inside an `if`, a `for` or a group (`...`), and a gap would be added to them. Change them in the code.';
  }
  // Only spacers: there is nothing they are between.
  if (count == 0 || widgets.isEmpty) return null;

  bool spacer(int i) => !widgets.contains(i);
  final between = <int>[];
  final distances = <double>[];
  for (var w = 0; w + 1 < widgets.length; w++) {
    final run = [for (var i = widgets[w] + 1; i < widgets[w + 1]; i++) i];
    between.addAll(run);
    distances.add(run.fold(0.0, (sum, i) => sum + _sizeOf(elements[i], ctx)!) + own * (run.length + 1));
  }
  return Spacers._(
    widget, list, ctx, count, refusal,
    [for (var i = 0; i < widgets.first; i++) if (spacer(i)) i],
    [for (var i = widgets.last + 1; i < elements.length; i++) i],
    distances, between, blocks, own,
  );
}
