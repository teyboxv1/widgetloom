/// A minimal text replacement: `content[offset, offset + length)` becomes
/// [replacement]. Offsets refer to the content the edit was computed against.
class SourceEdit {
  const SourceEdit(this.offset, this.length, this.replacement);

  final int offset;
  final int length;
  final String replacement;

  int get end => offset + length;

  factory SourceEdit.fromJson(Map<String, Object?> json) => SourceEdit(
        json['offset'] as int,
        json['length'] as int,
        json['replacement'] as String,
      );

  Map<String, Object?> toJson() =>
      {'offset': offset, 'length': length, 'replacement': replacement};

  @override
  bool operator ==(Object other) =>
      other is SourceEdit &&
      other.offset == offset &&
      other.length == length &&
      other.replacement == replacement;

  @override
  int get hashCode => Object.hash(offset, length, replacement);

  @override
  String toString() => 'SourceEdit($offset, $length, ${_quote(replacement)})';

  static String _quote(String s) => "'${s.replaceAll('\n', r'\n')}'";
}

List<SourceEdit> _sortedAscending(List<SourceEdit> edits) {
  final sorted = [...edits]..sort((a, b) => a.offset.compareTo(b.offset));
  for (var i = 1; i < sorted.length; i++) {
    if (sorted[i].offset < sorted[i - 1].end) {
      throw ArgumentError('Overlapping edits: ${sorted[i - 1]} and ${sorted[i]}');
    }
  }
  return sorted;
}

/// Applies non-overlapping [edits] to [content].
String applyEdits(String content, List<SourceEdit> edits) {
  final buffer = StringBuffer();
  var cursor = 0;
  for (final e in _sortedAscending(edits)) {
    if (e.end > content.length) {
      throw RangeError('Edit $e is outside content of length ${content.length}');
    }
    buffer
      ..write(content.substring(cursor, e.offset))
      ..write(e.replacement);
    cursor = e.end;
  }
  buffer.write(content.substring(cursor));
  return buffer.toString();
}

/// Edits that turn `applyEdits(original, edits)` back into [original],
/// expressed in the coordinates of the edited content.
List<SourceEdit> reverseEdits(String original, List<SourceEdit> edits) {
  final result = <SourceEdit>[];
  var delta = 0;
  for (final e in _sortedAscending(edits)) {
    result.add(SourceEdit(
      e.offset + delta,
      e.replacement.length,
      original.substring(e.offset, e.end),
    ));
    delta += e.replacement.length - e.length;
  }
  return result;
}

/// [first] then [second] (offsets into the text [first] leaves) as edits of
/// [original]. Text neither touches is not part of any edit.
/// The Dart twin of `composeEdits` in packages/protocol/src/batch.ts.
List<SourceEdit> composeEdits(String original, List<SourceEdit> first, List<SourceEdit> second) {
  // The text as pieces: ranges of [original], and new text.
  var pieces = <({int from, int to, String? text})>[];
  var at = 0;
  for (final e in _sortedAscending(first)) {
    if (e.offset > at) pieces.add((from: at, to: e.offset, text: null));
    if (e.replacement.isNotEmpty) pieces.add((from: 0, to: e.replacement.length, text: e.replacement));
    at = e.end;
  }
  if (at < original.length) pieces.add((from: at, to: original.length, text: null));

  final out = <({int from, int to, String? text})>[];
  var piece = 0;
  var used = 0; // characters of pieces[piece] already taken
  var position = 0; // in the text [first] leaves
  void take(int until, {required bool keep}) {
    while (position < until && piece < pieces.length) {
      final p = pieces[piece];
      final size = p.to - p.from;
      final n = until - position < size - used ? until - position : size - used;
      if (keep) out.add((from: p.from + used, to: p.from + used + n, text: p.text));
      position += n;
      used += n;
      if (used == size) {
        piece++;
        used = 0;
      }
    }
  }

  for (final e in _sortedAscending(second)) {
    take(e.offset, keep: true);
    if (e.replacement.isNotEmpty) out.add((from: 0, to: e.replacement.length, text: e.replacement));
    take(e.end, keep: false);
  }
  take(1 << 62, keep: true);

  final edits = <SourceEdit>[];
  final text = StringBuffer();
  at = 0;
  void flush(int to) {
    final replacement = text.toString();
    if (original.substring(at, to) != replacement) edits.add(SourceEdit(at, to - at, replacement));
    text.clear();
  }

  for (final p in out) {
    if (p.text case final s?) {
      text.write(s.substring(p.from, p.to));
    } else {
      flush(p.from);
      at = p.to;
    }
  }
  flush(original.length);
  return edits;
}
