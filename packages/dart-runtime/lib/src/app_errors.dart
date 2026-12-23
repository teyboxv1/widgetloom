/// One Flutter exception report of the running app, from whichever stream it
/// came: the `Flutter.Error` event (Android, desktop) or the text Flutter
/// prints (web, where structured errors are off by default).
class AppError {
  const AppError({
    required this.summary,
    this.library,
    this.context,
    this.widget,
    this.file,
    this.line,
    this.repeated = false,
  });

  /// The first useful line, such as `BoxConstraints forces an infinite width.`
  final String summary;

  /// `rendering library`, `widgets library`, `gesture`.
  final String? library;

  /// `during performLayout()`.
  final String? context;

  /// The widget Flutter blames, with its place in the project.
  final String? widget;
  final String? file;
  final int? line;

  /// Not the first error since the app started or was last reloaded.
  final bool repeated;

  Map<String, Object?> toJson() => {
        'summary': summary,
        if (library != null) 'library': library,
        if (context != null) 'context': context,
        if (widget != null) 'widget': widget,
        if (file != null) 'file': file,
        if (line != null) 'line': line,
        'repeated': repeated,
      };

  /// The data of a `Flutter.Error` extension event: a diagnostics tree.
  static AppError? fromEvent(Map<String, Object?> data) {
    String? summary;
    String? context;
    String? cause;
    void visit(Object? node, int depth) {
      if (node is! Map || depth > 6) return;
      final text = node['description'];
      if (text is String && text.trim().isNotEmpty) {
        if (node['level'] == 'summary' || node['type'] == 'ErrorSummary') summary ??= _oneLine(text);
        context ??= _contextOf(text);
      }
      if ('${node['name']}'.contains('error-causing widget')) {
        final children = [...?(node['children'] as List?), ...?(node['properties'] as List?)];
        if (children.isNotEmpty && children.first is Map) cause ??= '${(children.first as Map)['description']}';
      }
      for (final key in const ['properties', 'children']) {
        if (node[key] case final List list) {
          for (final n in list) {
            visit(n, depth + 1);
          }
        }
      }
    }

    visit(data, 0);
    final text = summary;
    if (text == null) return null;
    final place = _placeOf(cause);
    return AppError(
      summary: text,
      library: RegExp(r'^Exception caught by (.+)$').firstMatch('${data['description']}')?.group(1),
      context: context,
      widget: place?.widget,
      file: place?.file,
      line: place?.line,
      repeated: (data['errorsSinceReload'] as num? ?? 0) > 0,
    );
  }
}

int _openBrackets(String line) => '([{'.split('').fold(0, (n, c) => n + c.allMatches(line).length) -
    ')]}'.split('').fold(0, (n, c) => n + c.allMatches(line).length);

String _oneLine(String text) => text.trim().split(RegExp(r'\r?\n')).first.trim();

String? _contextOf(String text) =>
    RegExp(r'^The following .+? was thrown (.+?):?$', dotAll: true).firstMatch(text.trim())?.group(1)?.replaceAll(RegExp(r'\s+'), ' ');

/// `Row Row:file:///C:/app/lib/home.dart:12:5`
({String widget, String? file, int? line})? _placeOf(String? cause) {
  if (cause == null) return null;
  final m = RegExp(r'^(\w[\w<>, .-]*?)(?:-\[.*?\])?\s+\S*?((?:file|org-dartlang-app|package):\S+?):(\d+)(?::\d+)?$').firstMatch(cause.trim());
  if (m == null) return null;
  final uri = Uri.tryParse(m.group(2)!);
  return (
    widget: m.group(1)!,
    file: uri == null ? null : (uri.isScheme('file') ? uri.toFilePath() : uri.toString()),
    line: int.parse(m.group(3)!),
  );
}

/// Finds Flutter's error reports in what the app prints. A report may arrive
/// whole (web) or line by line. Flutter shortens every error after the first
/// since a reload to `Another exception was thrown: <summary>`.
class AppErrorText {
  static final _start = RegExp(r'══╡ EXCEPTION CAUGHT BY (.+?) ╞');
  static final _end = RegExp(r'^[═]{20,}$');
  static final _again = RegExp(r'Another exception was thrown: (.+)$');

  var _rest = '';
  String? _library;
  List<String>? _block;

  /// True while a report has begun and its end has not arrived.
  bool get pending => _block != null;

  List<AppError> add(String text) {
    final lines = (_rest + text).split('\n');
    _rest = lines.removeLast();
    // A line that is never finished would be kept forever.
    if (_rest.length > 20000) _rest = '';
    final out = <AppError>[];
    for (final raw in lines) {
      final line = raw.replaceFirst(RegExp(r'\r$'), '');
      if (_start.firstMatch(line) case final m?) {
        out.addAll(flush());
        _library = m.group(1)!.toLowerCase();
        _block = [];
      } else if (_again.firstMatch(line) case final m?) {
        out.addAll(flush());
        out.add(AppError(summary: m.group(1)!.trim(), repeated: true));
      } else if (_block case final block?) {
        if (_end.hasMatch(line.trim())) {
          out.addAll(flush());
        } else if (block.length < 400) {
          block.add(line);
        }
      }
    }
    return out;
  }

  /// The report that has begun, as far as it arrived.
  List<AppError> flush() {
    final block = _block;
    final library = _library;
    _block = _library = null;
    if (block == null) return const [];
    var i = 0;
    String? context;
    while (i < block.length && block[i].trim().isEmpty) {
      i++;
    }
    if (i < block.length && block[i].startsWith('The following ')) {
      // Long widget descriptions wrap: the sentence ends with a colon.
      var last = i;
      var open = _openBrackets(block[last]);
      while (last < block.length - 1 &&
          last < i + 8 &&
          (open > 0 || !block[last].trimRight().endsWith(':')) &&
          block[last + 1].trim().isNotEmpty) {
        open += _openBrackets(block[++last]);
      }
      context = _contextOf(block.sublist(i, last + 1).join(' '));
      i = last + 1;
    }
    while (i < block.length && block[i].trim().isEmpty) {
      i++;
    }
    if (i >= block.length) return const [];
    var summary = block[i].trim();
    // Flutter wraps text at 100 columns.
    while (i + 1 < block.length && block[i].length > 80 && summary.length < 400 && block[i + 1].trim().isNotEmpty) {
      summary = '$summary ${block[++i].trim()}';
    }
    ({String widget, String? file, int? line})? place;
    final at = block.indexWhere((l) => l.contains('relevant error-causing widget was'));
    if (at >= 0 && at + 1 < block.length) {
      final rest = [for (final l in block.skip(at + 1).takeWhile((l) => l.trim().isNotEmpty)) l.trim()];
      place = _placeOf(rest.firstOrNull) ?? _placeOf(rest.take(2).join(' '));
    }
    return [
      AppError(
        summary: summary,
        library: library,
        context: context,
        widget: place?.widget,
        file: place?.file,
        line: place?.line,
      ),
    ];
  }
}
