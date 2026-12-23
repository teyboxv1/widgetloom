import 'dart:io';

import 'package:path/path.dart' as p;

/// A throwaway copy of the fixture package (same name and resolved
/// dependencies, empty `lib/`) at `test/.<name>_pkg`. Tests that write files
/// into a `lib/` use one each, because test files run in parallel and the
/// golden cases resolve against `test/fixtures/lib`.
Directory scratchPackage(String name) {
  final pkg = Directory(p.absolute('test', '.${name}_pkg'));
  if (pkg.existsSync()) pkg.deleteSync(recursive: true);
  Directory(p.join(pkg.path, 'lib')).createSync(recursive: true);
  Directory(p.join(pkg.path, '.dart_tool')).createSync();
  for (final f in ['pubspec.yaml', 'analysis_options.yaml', p.join('.dart_tool', 'package_config.json')]) {
    final from = File(p.join('test', 'fixtures', f));
    if (from.existsSync()) from.copySync(p.join(pkg.path, f));
  }
  return pkg;
}

/// Removes a [scratchPackage]; a file still held open is left for next time.
void removeScratchPackage(Directory pkg) {
  try {
    if (pkg.existsSync()) pkg.deleteSync(recursive: true);
  } on FileSystemException {
    // Windows: the analyzer may still hold a file. The next run deletes it first.
  }
}
