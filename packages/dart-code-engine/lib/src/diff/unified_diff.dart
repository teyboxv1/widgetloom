/// Lines that differ between two texts, at one place.
class LineChange {
  LineChange(this.start, this.removed, this.newStart, this.added);

  /// 0-based line in the old text, and in the new one.
  final int start;
  final int newStart;
  final List<String> removed;
  final List<String> added;
}

/// The lines of [s]; a line break at the end does not start another line.
List<String> _lines(String s) {
  final lines = s.split(RegExp(r'\r?\n'));
  if (lines.last.isEmpty) lines.removeLast();
  return lines;
}

/// Above this many changed lines, the texts are shown as replaced as a whole.
const _maxChanges = 1000;

/// The shortest set of removed and added lines that turns [before] into
/// [after] (Myers). Mirrored by `lineChanges` in packages/protocol/src/batch.ts;
/// both are tested against test/fixtures/line_diffs.json.
List<LineChange> lineChanges(String before, String after) => _changes(_lines(before), _lines(after));

List<LineChange> _changes(List<String> a, List<String> b) {
  var start = 0;
  while (start < a.length && start < b.length && a[start] == b[start]) {
    start++;
  }
  var endA = a.length;
  var endB = b.length;
  while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) {
    endA--;
    endB--;
  }
  final n = endA - start;
  final m = endB - start;
  if (n == 0 && m == 0) return const [];

  // reach[k]: how far into [a] the best path on diagonal k (a - b) gets.
  final reach = <int, int>{1: 0};
  final steps = <Map<int, int>>[];
  var found = false;
  for (var d = 0; d <= n + m && d <= _maxChanges && !found; d++) {
    steps.add({for (var k = -d + 1; k <= d + 1; k++) k: ?reach[k]});
    for (var k = -d; k <= d; k += 2) {
      var x = k == -d || (k != d && reach[k - 1]! < reach[k + 1]!) ? reach[k + 1]! : reach[k - 1]! + 1;
      while (x < n && x - k < m && a[start + x] == b[start + x - k]) {
        x++;
      }
      reach[k] = x;
      if (x >= n && x - k >= m) {
        found = true;
        break;
      }
    }
  }
  if (!found) return [LineChange(start, a.sublist(start, endA), start, b.sublist(start, endB))];

  // Back from the end: which lines of each side are not in the other.
  final goneA = <int>{};
  final newB = <int>{};
  var x = n, y = m;
  for (var d = steps.length - 1; d > 0; d--) {
    final v = steps[d];
    final k = x - y;
    final down = k == -d || (k != d && v[k - 1]! < v[k + 1]!);
    final from = down ? k + 1 : k - 1;
    x = v[from]!;
    y = x - from;
    if (down) {
      newB.add(y);
    } else {
      goneA.add(x);
    }
  }

  final out = <LineChange>[];
  var i = 0, j = 0;
  while (i < n || j < m) {
    if (!goneA.contains(i) && !newB.contains(j)) {
      i++;
      j++;
      continue;
    }
    final i0 = i, j0 = j;
    while (goneA.contains(i)) {
      i++;
    }
    while (newB.contains(j)) {
      j++;
    }
    out.add(LineChange(start + i0, a.sublist(start + i0, start + i), start + j0, b.sublist(start + j0, start + j)));
  }
  return out;
}

/// How many lines a diff removes and adds: its `-` and `+` lines.
typedef LineCount = ({int removed, int added});

LineCount countLines(String before, String after) {
  var removed = 0, added = 0;
  for (final c in lineChanges(before, after)) {
    removed += c.removed.length;
    added += c.added.length;
  }
  return (removed: removed, added: added);
}

/// A unified diff of one file with [context] lines around each change.
/// Changes with no more than `2 * context` lines between them share a hunk,
/// so nothing between distant changes is shown. Empty when nothing changed.
String unifiedDiff(String before, String after, {String path = 'file.dart', int context = 2}) {
  final a = _lines(before);
  final changes = _changes(a, _lines(after));
  if (changes.isEmpty) return '';
  final hunks = <List<LineChange>>[];
  for (final c in changes) {
    final last = hunks.lastOrNull?.last;
    if (last != null && c.start - (last.start + last.removed.length) <= 2 * context) {
      hunks.last.add(c);
    } else {
      hunks.add([c]);
    }
  }
  final out = StringBuffer()
    ..writeln('--- a/$path')
    ..writeln('+++ b/$path');
  for (final hunk in hunks) {
    final top = hunk.first.start - context < 0 ? 0 : hunk.first.start - context;
    final body = <String>[];
    var at = top;
    var grown = 0;
    for (final c in hunk) {
      body
        ..addAll(a.sublist(at, c.start).map((l) => ' $l'))
        ..addAll(c.removed.map((l) => '-$l'))
        ..addAll(c.added.map((l) => '+$l'));
      at = c.start + c.removed.length;
      grown += c.added.length - c.removed.length;
    }
    final bottom = at + context > a.length ? a.length : at + context;
    body.addAll(a.sublist(at, bottom).map((l) => ' $l'));
    final newTop = hunk.first.newStart - (hunk.first.start - top);
    final (oldSize, newSize) = (bottom - top, bottom - top + grown);
    // An empty side is numbered by the line before it.
    out.writeln('@@ -${oldSize == 0 ? top : top + 1},$oldSize +${newSize == 0 ? newTop : newTop + 1},$newSize @@');
    body.forEach(out.writeln);
  }
  return out.toString();
}
