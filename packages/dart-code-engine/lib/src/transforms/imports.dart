import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:path/path.dart' as p;

import '../diff/source_edit.dart';
import 'edit_context.dart';

/// How [unit] (the file [path]) should import [libraryFile] of its own
/// package: the way it already imports the package's other files, relative
/// when it has none. A file outside `lib/` can only use the `package:` form.
String importUriFor(CompilationUnit unit, String path, {required String libraryFile, required String libraryUri, required String packageRoot}) {
  final relative = p.relative(libraryFile, from: p.dirname(path)).replaceAll(r'\', '/');
  if (!libraryUri.startsWith('package:')) return relative;
  final self = libraryUri.substring(0, libraryUri.indexOf('/') + 1);
  final usesPackageImports = unit.directives
      .whereType<ImportDirective>()
      .any((d) => d.uri.stringValue?.startsWith(self) ?? false);
  return usesPackageImports || !p.isWithin(p.join(packageRoot, 'lib'), path) ? libraryUri : relative;
}

/// `dart:`, then `package:`, then relative imports.
int _section(String uri) => uri.startsWith('dart:') ? 0 : uri.startsWith('package:') ? 1 : 2;

/// Inserts an import of [uri] where the file's own order puts it: in the
/// section of its kind (`dart:`, `package:`, relative), in alphabetical order
/// when that section is alphabetical and last otherwise. A new section goes
/// between the others, after a blank line unless the file's sections have
/// none. Existing imports are never moved.
SourceEdit addImport(CompilationUnit unit, String uri, EditContext ctx) {
  final eol = ctx.eol;
  final imports = unit.directives.whereType<ImportDirective>().toList();
  if (imports.isEmpty) {
    final line = "import '$uri';";
    final first = unit.directives.firstOrNull;
    if (first is LibraryDirective) return SourceEdit(_lineEnd(first, ctx), 0, '$eol$eol$line');
    // Imports come before every other directive.
    return SourceEdit(first == null ? 0 : _lineStart(first, ctx), 0, '$line$eol$eol');
  }
  String uriOf(ImportDirective d) => d.uri.stringValue ?? '';
  final quote = imports.every((d) => ctx.textOf(d.uri).startsWith('"')) ? '"' : "'";
  final line = 'import $quote$uri$quote;';

  final section = [for (final d in imports) if (_section(uriOf(d)) == _section(uri)) d];
  if (section.isNotEmpty) {
    var sorted = true;
    for (var i = 1; i < section.length; i++) {
      if (uriOf(section[i - 1]).compareTo(uriOf(section[i])) > 0) sorted = false;
    }
    final next = sorted ? section.indexWhere((d) => uriOf(d).compareTo(uri) > 0) : -1;
    if (next == 0) return SourceEdit(_lineStart(section.first, ctx), 0, '$line$eol');
    final after = section[next < 0 ? section.length - 1 : next - 1];
    return SourceEdit(_lineEnd(after, ctx), 0, '$eol$line');
  }

  // A blank line between sections, unless this file has sections without one.
  var blank = eol;
  for (var i = 1; i < imports.length; i++) {
    final a = imports[i - 1], b = imports[i];
    if (_section(uriOf(a)) == _section(uriOf(b))) continue;
    final between = ctx.content.substring(a.end, b.offset);
    blank = RegExp(r'\n[ \t]*\r?\n').hasMatch(between) ? eol : '';
    break;
  }
  final before = imports.lastIndexWhere((d) => _section(uriOf(d)) < _section(uri));
  if (before < 0) return SourceEdit(_lineStart(imports.first, ctx), 0, '$line$eol$blank');
  return SourceEdit(_lineEnd(imports[before], ctx), 0, '$eol$blank$line');
}

/// [addImport] for each of [uris], as edits of the same text: every one goes
/// where the file with the others in it puts it.
List<SourceEdit> addImports(CompilationUnit unit, Iterable<String> uris, EditContext ctx) {
  final added = <int, String>{};
  var text = ctx.content;
  var now = unit;
  for (final uri in uris) {
    final edit = addImport(now, uri, EditContext(text, path: ctx.path));
    // Back to where that is in the file as it was.
    var shift = 0;
    int? at;
    for (final offset in added.keys.toList()..sort()) {
      final start = offset + shift;
      final inserted = added[offset]!;
      if (edit.offset < start) break;
      if (edit.offset <= start + inserted.length) {
        final cut = edit.offset - start;
        added[offset] = inserted.replaceRange(cut, cut, edit.replacement);
        at = offset;
        break;
      }
      shift += inserted.length;
    }
    if (at == null) added[edit.offset - shift] = edit.replacement;
    text = applyEdits(text, [edit]);
    now = parseString(content: text, throwIfDiagnostics: false).unit;
  }
  return [for (final offset in added.keys.toList()..sort()) SourceEdit(offset, 0, added[offset]!)];
}

/// After [d], and a comment at the end of its line.
int _lineEnd(Directive d, EditContext ctx) {
  final newline = ctx.content.indexOf('\n', d.end);
  final limit = newline < 0 ? ctx.content.length : newline;
  var end = d.end;
  for (Token? c = d.endToken.next?.precedingComments; c != null && c.end <= limit; c = c.next) {
    end = c.end;
  }
  return ctx.content.substring(end, limit).trim().isEmpty ? end : d.end;
}

/// Where [d] starts, with the `// ignore:` lines right above it. Other
/// comments may be about the file (a licence), so they stay where they are.
int _lineStart(Directive d, EditContext ctx) {
  var start = d.offset;
  final comments = <Token>[];
  for (Token? c = d.beginToken.precedingComments; c != null; c = c.next) {
    comments.add(c);
  }
  for (final c in comments.reversed) {
    if (!RegExp(r'^//\s*ignore:').hasMatch(c.lexeme) || ctx.lineIndentAt(c.offset) == null) break;
    start = c.offset;
  }
  return start;
}
