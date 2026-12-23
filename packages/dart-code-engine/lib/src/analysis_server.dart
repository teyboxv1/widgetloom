import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:path/path.dart' as p;

import 'diff/source_edit.dart';
import 'errors.dart';

/// A minimal client for the Dart analysis server's own protocol
/// (`dart language-server --protocol=analyzer`), used for refactorings the
/// engine does not implement itself: today `EXTRACT_WIDGET` (Phase 7 S7).
///
/// Started on first use and kept running; analysis roots grow as packages
/// are used. File content is sent as an overlay, so unsaved editor buffers
/// are what gets refactored.
class AnalysisServerClient {
  AnalysisServerClient(this.dartExecutable);

  /// `dart` from the SDK the user's project uses.
  final String dartExecutable;

  Process? _process;
  Future<void>? _starting;
  final _pending = <String, Completer<Map<String, Object?>>>{};
  final _roots = <String>{};
  var _nextId = 0;

  /// The SDK's `dart` next to [sdkPath], or the running Dart's SDK when null.
  static String dartFor(String? sdkPath) {
    final exe = Platform.isWindows ? 'dart.exe' : 'dart';
    if (sdkPath != null) return p.join(sdkPath, 'bin', exe);
    // Under `dart test` the running executable is the SDK's dart.
    return Platform.resolvedExecutable;
  }

  Future<void> _ensureStarted() => _starting ??= () async {
    final process = await Process.start(dartExecutable, [
      'language-server',
      '--protocol=analyzer',
      '--client-id=widgetloom',
    ]);
    _process = process;
    process.stdout.transform(utf8.decoder).transform(const LineSplitter()).listen(_onLine);
    process.stderr.drain<void>();
    unawaited(
      process.exitCode.then((_) {
        _process = null;
        _starting = null;
        _roots.clear();
        for (final c in _pending.values) {
          c.completeError(const EngineException(ErrorCode.invalidOperation, 'Dart\'s code checker stopped answering. Try again, or reload the window.'));
        }
        _pending.clear();
      }),
    );
  }();

  void _onLine(String line) {
    Object? message;
    try {
      message = jsonDecode(line);
    } catch (_) {
      return;
    }
    if (message is! Map<String, Object?>) return;
    final id = message['id'];
    if (id is String) _pending.remove(id)?.complete(message);
  }

  Future<Map<String, Object?>> _call(
    String method,
    Map<String, Object?> params, {
    Duration timeout = const Duration(seconds: 60),
  }) async {
    await _ensureStarted();
    final id = '${++_nextId}';
    final completer = Completer<Map<String, Object?>>();
    _pending[id] = completer;
    _process!.stdin.writeln(jsonEncode({'id': id, 'method': method, 'params': params}));
    final response = await completer.future.timeout(
      timeout,
      onTimeout: () {
        _pending.remove(id);
        throw EngineException(ErrorCode.invalidOperation, 'Dart\'s code checker stopped answering. Try again, or reload the window.');
      },
    );
    if (response['error'] case final Map error) {
      throw EngineException(ErrorCode.invalidOperation, 'Dart could not make this change: "${error['message']}" Make it in the code.');
    }
    return (response['result'] as Map?)?.cast<String, Object?>() ?? const {};
  }

  Future<void> _ensureRoot(String root) async {
    final normalized = p.normalize(p.absolute(root));
    if (_roots.contains(normalized)) return;
    _roots.add(normalized);
    await _call('analysis.setAnalysisRoots', {'included': _roots.toList(), 'excluded': <String>[]});
  }

  /// The edits `EXTRACT_WIDGET` makes for the widget expression at
  /// [offset]..+[length] of [file] (whose current text is [content]),
  /// moved into a new class [name]. Edits are in original offsets.
  Future<List<SourceEdit>> extractWidget({
    required String packageRoot,
    required String file,
    required String content,
    required int offset,
    required int length,
    required String name,
  }) async {
    final path = p.normalize(p.absolute(file));
    await _ensureRoot(packageRoot);
    await _call('analysis.updateContent', {
      'files': {
        path: {'type': 'add', 'content': content},
      },
    });
    try {
      // Waits until the file (with the overlay) is analyzed.
      await _call('analysis.getErrors', {'file': path});
      final result = await _call('edit.getRefactoring', {
        'kind': 'EXTRACT_WIDGET',
        'file': path,
        'offset': offset,
        'length': length,
        'validateOnly': false,
        'options': {'name': name},
      });
      final problems = [
        for (final key in ['initialProblems', 'optionsProblems', 'finalProblems'])
          ...((result[key] as List?) ?? const []).cast<Map>(),
      ].where((p) => p['severity'] == 'ERROR' || p['severity'] == 'FATAL').toList();
      if (problems.isNotEmpty) {
        throw EngineException(ErrorCode.invalidOperation, 'This can\'t become a component. Dart says: "${problems.first['message']}" Select another widget, or make it in the code.');
      }
      final change = result['change'] as Map?;
      final edits = <SourceEdit>[];
      for (final fileEdit in ((change?['edits'] as List?) ?? const []).cast<Map>()) {
        if (!p.equals(fileEdit['file'] as String, path)) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'Making this a component would also change another file. Make it in the code.',
          );
        }
        for (final e in (fileEdit['edits'] as List).cast<Map>()) {
          edits.add(SourceEdit(e['offset'] as int, e['length'] as int, e['replacement'] as String));
        }
      }
      if (edits.isEmpty) {
        throw const EngineException(ErrorCode.invalidOperation, 'Dart found nothing here to make a component of. Select another widget.');
      }
      edits.sort((a, b) => a.offset.compareTo(b.offset));
      return edits;
    } finally {
      await _call('analysis.updateContent', {
        'files': {
          path: {'type': 'remove'},
        },
      });
    }
  }

  Future<void> dispose() async {
    final process = _process;
    if (process == null) return;
    try {
      await _call('server.shutdown', {}, timeout: const Duration(seconds: 5));
    } catch (_) {}
    process.kill();
  }
}
