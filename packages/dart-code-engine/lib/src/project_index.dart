import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:path/path.dart' as p;

/// Names of the classes a package declares under `lib/`, from an unresolved
/// parse (fast, no SDK needed). Used to tell the user's own widgets apart
/// from Flutter's: the user's widgets are inspect-only until shared-component
/// editing exists.
class ProjectClassIndex {
  final _files = <String, ({DateTime modified, Set<String> classes})>{};

  Set<String> classesIn(String packageRoot) {
    final lib = Directory(p.join(packageRoot, 'lib'));
    if (!lib.existsSync()) return const {};
    final names = <String>{};
    final seen = <String>{};
    for (final entity in lib.listSync(recursive: true, followLinks: false)) {
      if (entity is! File || !entity.path.endsWith('.dart')) continue;
      final path = p.normalize(entity.path);
      seen.add(path);
      final modified = entity.lastModifiedSync();
      var cached = _files[path];
      if (cached == null || cached.modified != modified) {
        cached = (modified: modified, classes: _parse(entity));
        _files[path] = cached;
      }
      names.addAll(cached.classes);
    }
    _files.removeWhere((path, _) => p.isWithin(lib.path, path) && !seen.contains(path));
    return names;
  }

  static Set<String> _parse(File file) {
    try {
      final unit = parseString(
        content: file.readAsStringSync(),
        path: file.path,
        throwIfDiagnostics: false,
      ).unit;
      return {
        for (final d in unit.declarations.whereType<ClassDeclaration>())
          d.namePart.typeName.lexeme,
      };
    } on FileSystemException {
      return const {};
    }
  }
}

/// Directory of the nearest `pubspec.yaml` above [path], or null.
String? packageRootOf(String path) {
  var dir = p.dirname(p.normalize(p.absolute(path)));
  while (true) {
    if (File(p.join(dir, 'pubspec.yaml')).existsSync()) return dir;
    final parent = p.dirname(dir);
    if (parent == dir) return null;
    dir = parent;
  }
}
