import 'dart:convert';
import 'dart:io';

import 'package:analyzer/dart/analysis/analysis_context.dart';
import 'package:analyzer/dart/analysis/analysis_context_collection.dart';
import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/diagnostic/diagnostic.dart';
import 'package:analyzer/file_system/overlay_file_system.dart';
import 'package:analyzer/file_system/physical_file_system.dart';
import 'package:analyzer/source/line_info.dart';
import 'package:crypto/crypto.dart';
import 'package:path/path.dart' as p;

import 'analysis_server.dart';
import 'diff/source_edit.dart';
import 'diff/unified_diff.dart';
import 'errors.dart';
import 'format/edited_code.dart';
import 'index/project_symbols.dart';
import 'inspect/source_values.dart';
import 'mapping/locator.dart';
import 'operations.dart';
import 'transforms/component_insert.dart';
import 'transforms/components.dart';
import 'transforms/edit_context.dart';
import 'transforms/flex_fill.dart';
import 'transforms/flutter_types.dart';
import 'transforms/icon_glyph.dart';
import 'transforms/imports.dart';
import 'transforms/reorder.dart';
import 'transforms/move.dart';
import 'transforms/previews.dart';
import 'transforms/samples.dart';
import 'transforms/wrappers.dart';
import 'transforms/tokens.dart';
import 'project_index.dart' show packageRootOf;
import 'transforms/several.dart';
import 'transforms/structure.dart';
import 'transforms/widget_transforms.dart';

/// For where `p` names a parameter.
bool _samePath(String a, String b) => p.equals(a, b);

String sha256Of(String content) =>
    sha256.convert(utf8.encode(content)).toString();

/// A resolved file the engine has opened and not written.
class OpenedUnit {
  OpenedUnit(this.path, this.content, this.sha, this.resolved, this.context, this.offset);

  final String path;
  final String content;
  final String sha;
  final ResolvedUnitResult resolved;
  final AnalysisContext context;
  final int offset;
}

/// Where the last [_open] spent its time. The first context for a package
/// builds the analyzer SDK summary; later opens of that package do not.
class OpenProfile {
  OpenProfile({required this.collectionMs, required this.resolveMs, required this.createdCollection});

  final int collectionMs;
  final int resolveMs;
  final bool createdCollection;
}

/// What to edit: a file location (from Flutter's `creationLocation`) plus a
/// typed operation.
class TransformRequest {
  TransformRequest({
    required this.file,
    required this.operation,
    this.offset,
    this.line,
    this.column,
    this.expectedSha256,
    this.workspaceRoot,
    this.content,
  }) {
    if (offset == null && (line == null || column == null)) {
      throw const EngineException(
          ErrorCode.invalidRequest, 'need offset or line+column');
    }
  }

  final String file;
  final VisualOperation operation;
  final int? offset;

  /// 1-based, as reported by Flutter's `creationLocation`.
  final int? line;
  final int? column;

  /// If set, the edit is refused when the file content no longer matches.
  final String? expectedSha256;

  /// If set, files outside this directory are refused.
  final String? workspaceRoot;

  /// The editor's (possibly unsaved) text. When set it is analysed instead of
  /// the file on disk, and edits are computed against it.
  final String? content;

  factory TransformRequest.fromJson(Map<String, Object?> json) {
    final op = json['operation'];
    if (json['file'] is! String || op is! Map) {
      throw const EngineException(
          ErrorCode.invalidRequest, 'request needs "file" and "operation"');
    }
    return TransformRequest(
      file: json['file'] as String,
      operation: VisualOperation.fromJson(op.cast<String, Object?>()),
      offset: json['offset'] as int?,
      line: json['line'] as int?,
      column: json['column'] as int?,
      expectedSha256: json['expectedSha256'] as String?,
      workspaceRoot: json['workspaceRoot'] as String?,
      content: json['content'] as String?,
    );
  }
}

class TransformTarget {
  TransformTarget(this.widgetType, this.libraryUri, this.offset, this.line,
      this.column, this.source);

  final String widgetType;
  final String libraryUri;
  final int offset;
  final int line;
  final int column;

  /// First line of the matched constructor call, for display.
  final String source;

  Map<String, Object?> toJson() => {
        'widgetType': widgetType,
        'libraryUri': libraryUri,
        'offset': offset,
        'line': line,
        'column': column,
        'source': source,
      };
}

class TransformResult {
  TransformResult.success({
    required this.file,
    required this.sourceSha256,
    required this.target,
    required this.edits,
    required this.originalContent,
    required this.newContent,
    required this.errorsBefore,
    required this.errorsAfter,
    required this.elapsedMs,
    this.selectAfter,
    this.otherFiles = const [],
    this.notes = const [],
    this.callSites,
    this.previewSites,
    this.expanded,
  }) : error = null;

  TransformResult.failure(this.file, this.error, {this.elapsedMs = 0})
      : sourceSha256 = null,
        target = null,
        edits = const [],
        originalContent = null,
        newContent = null,
        errorsBefore = null,
        errorsAfter = null,
        selectAfter = null,
        otherFiles = const [],
        notes = const [],
        callSites = null,
        previewSites = null,
        expanded = null;

  /// Other files the edit writes (component operations, Phase 7 S7).
  final List<FileChange> otherFiles;

  /// Things the user should know about the edit (e.g. a preview not written).
  final List<String> notes;

  /// Add parameter: how many calls were given the old value. Link colour: how
  /// many copies were replaced.
  final int? callSites;

  /// How many of [callSites] are in previews, which are no place the app uses
  /// the component.
  final int? previewSites;

  /// A size change that wrapped the widget in `Expanded` (`added`) or took
  /// that away (`removed`).
  final String? expanded;

  /// Where the moved widget's constructor is after a reorder (1-based), so
  /// the caller can keep it selected across the reload.
  final ({int line, int column})? selectAfter;

  final String file;
  final EngineException? error;
  final String? sourceSha256;
  final TransformTarget? target;
  final List<SourceEdit> edits;
  final String? originalContent;
  final String? newContent;

  /// Analyzer errors (severity: error) in the file before/after the edit.
  final int? errorsBefore;
  final int? errorsAfter;
  final int elapsedMs;

  bool get ok => error == null;

  /// Every file the edit writes: name, text before and text after.
  Iterable<(String, String, String)> get _files => [
        (p.basename(file), originalContent!, newContent!),
        for (final f in otherFiles) (p.basename(f.path), f.original, f.newContent),
      ];

  String get diff =>
      ok ? _files.map((f) => unifiedDiff(f.$2, f.$3, path: f.$1, context: 1)).where((d) => d.isNotEmpty).join('\n') : '';

  /// Lines removed and added in all files: the `-` and `+` lines of [diff].
  late final LineCount lines = ok
      ? _files.map((f) => countLines(f.$2, f.$3)).reduce((a, b) => (removed: a.removed + b.removed, added: a.added + b.added))
      : (removed: 0, added: 0);

  int get changedLines => lines.removed + lines.added;

  Map<String, Object?> toJson() => ok
      ? {
          'ok': true,
          'file': file,
          'sourceSha256': sourceSha256,
          'newSha256': sha256Of(newContent!),
          'target': target!.toJson(),
          'edits': [for (final e in edits) e.toJson()],
          'changedLines': changedLines,
          'removedLines': lines.removed,
          'addedLines': lines.added,
          'analyzerErrorsBefore': errorsBefore,
          'analyzerErrorsAfter': errorsAfter,
          'elapsedMs': elapsedMs,
          'diff': diff,
          if (selectAfter case final s?)
            'selectAfter': {'line': s.line, 'column': s.column},
          if (otherFiles.isNotEmpty)
            'otherFiles': [
              for (final f in otherFiles)
                {
                  'file': f.path,
                  'created': f.created,
                  if (!f.created) 'sourceSha256': sha256Of(f.original),
                  'newSha256': sha256Of(f.newContent),
                  'edits': [for (final e in f.edits) e.toJson()],
                },
            ],
          if (notes.isNotEmpty) 'notes': notes,
          if (callSites != null) 'callSites': callSites,
          if (previewSites != null) 'previewSites': previewSites,
          if (expanded != null) 'expanded': expanded,
        }
      : {'ok': false, 'file': file, 'error': error!.toJson()};
}

final _generatedSuffixes = [
  '.g.dart', '.freezed.dart', '.gr.dart', '.config.dart', '.mocks.dart', //
  '.pb.dart', '.pbenum.dart', '.gen.dart',
];

/// True for code generator output, which is read-only by default.
bool isGeneratedFile(String path, String content) {
  final name = p.basename(path);
  if (_generatedSuffixes.any(name.endsWith)) return true;
  final head = content.length > 800 ? content.substring(0, 800) : content;
  final upper = head.toUpperCase();
  return upper.contains('GENERATED CODE') ||
      upper.contains('DO NOT EDIT') ||
      head.contains('@generated');
}

/// The Dart transformation engine: location + typed operation -> minimal,
/// validated [SourceEdit]s. Never writes unless [applyToDisk] is called.
class TransformEngine {
  TransformEngine({this.validateSemantics = true, this.sdkPath});

  /// Re-resolve the edited content in memory and refuse edits that introduce
  /// new analyzer errors.
  final bool validateSemantics;

  /// Dart SDK to analyse against. Required when running as a compiled
  /// executable (there is no SDK next to the binary).
  final String? sdkPath;

  final _provider = OverlayResourceProvider(PhysicalResourceProvider.INSTANCE);

  /// One warm analysis context per package root: the first resolve of a
  /// Flutter file is slow (SDK + flutter summaries), later ones are fast.
  final _collections = <String, AnalysisContextCollection>{};

  final _formatter = EditFormatter();

  /// Timings of the most recent [_open], for measurement. Not a protocol field.
  OpenProfile? lastOpenProfile;

  /// The Dart analysis server, for refactorings the engine doesn't implement
  /// itself (extract widget). Started on first use.
  AnalysisServerClient? _server;

  static String _packageRoot(String path) {
    var dir = p.dirname(path);
    while (true) {
      if (File(p.join(dir, 'pubspec.yaml')).existsSync()) return dir;
      final parent = p.dirname(dir);
      if (parent == dir) return p.dirname(path);
      dir = parent;
    }
  }

  Future<void> dispose() async {
    await _server?.dispose();
    _server = null;
    for (final c in _collections.values) {
      await c.dispose();
    }
    _collections.clear();
  }

  /// Resolves [path] without writing. The caller removes the overlay.
  Future<OpenedUnit> _open({
    required String path,
    int? offset,
    int? line,
    int? column,
    String? expectedSha256,
    String? workspaceRoot,
    String? contentOverride,
  }) async {
    if (offset == null && (line == null || column == null)) {
      throw const EngineException(
          ErrorCode.invalidRequest, 'need offset or line+column');
    }
    final file = File(path);
    if (!file.existsSync()) {
      throw EngineException(ErrorCode.fileNotFound, '${p.basename(path)} is not there any more. Press Refresh, then select the widget again.');
    }
    if (workspaceRoot case final root?) {
      if (!p.isWithin(p.normalize(p.absolute(root)), path)) {
        throw EngineException(
            ErrorCode.outsideWorkspace, '${p.basename(path)} is not in the folder that is open. Open its folder to change it here.');
      }
    }
    final content = contentOverride ?? file.readAsStringSync();
    if (isGeneratedFile(path, content)) {
      throw EngineException(ErrorCode.generatedFile,
          '${p.basename(path)} is written by a code generator, which would overwrite the change. Change what it is generated from instead.');
    }
    final sha = sha256Of(content);
    if (expectedSha256 != null && expectedSha256 != sha) {
      throw const EngineException(ErrorCode.staleSource,
          'The file changed while this was being worked out. Try again.');
    }

    final provider = _provider;
    final root = _packageRoot(path);
    AnalysisContext contextFor() {
      try {
        return (_collections[root] ??= AnalysisContextCollection(
                includedPaths: [root],
                resourceProvider: provider,
                sdkPath: sdkPath))
            .contextFor(path);
      } on StateError {
        return (_collections[path] ??= AnalysisContextCollection(
                includedPaths: [path],
                resourceProvider: provider,
                sdkPath: sdkPath))
            .contextFor(path);
      }
    }

    if (contentOverride != null) {
      provider.setOverlay(path,
          content: contentOverride,
          modificationStamp: DateTime.now().microsecondsSinceEpoch);
    }
    final hadCollection = _collections.containsKey(root) || _collections.containsKey(path);
    final contextWatch = Stopwatch()..start();
    var context = contextFor();
    final collectionMs = contextWatch.elapsedMilliseconds;
    contextWatch.reset();
    Future<SomeResolvedUnitResult> resolve() async {
      try {
        context.changeFile(path);
        await context.applyPendingFileChanges();
        return await context.currentSession.getResolvedUnit(path);
      } on DisposedAnalysisContextResult catch (disposed) {
        return disposed;
      }
    }

    var resolved = await resolve();
    if (resolved is DisposedAnalysisContextResult) {
      await _collections.remove(root)?.dispose();
      await _collections.remove(path)?.dispose();
      context = contextFor();
      resolved = await resolve();
    }
    if (resolved is! ResolvedUnitResult) {
      throw EngineException(
          ErrorCode.unresolvedWidget, 'Dart could not read ${p.basename(path)}. Run `flutter pub get`, then try again.');
    }
    if (resolved.content != content) {
      throw const EngineException(
          ErrorCode.staleSource, 'The file changed while this was being worked out. Try again.');
    }
    lastOpenProfile = OpenProfile(
      collectionMs: collectionMs,
      resolveMs: contextWatch.elapsedMilliseconds,
      createdCollection: !hadCollection,
    );

    final lineInfo = resolved.lineInfo;
    final at = offset ?? lineInfo.getOffsetOfLine(line! - 1) + column! - 1;
    if (at < 0 || at > content.length) {
      throw const EngineException(
          ErrorCode.noWidgetAtLocation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
    }
    return OpenedUnit(path, content, sha, resolved, context, at);
  }

  Future<TransformResult> compute(TransformRequest request) async {
    final watch = Stopwatch()..start();
    final path = p.normalize(p.absolute(request.file));
    try {
      final result = await _compute(request, path);
      return result;
    } on EngineException catch (e) {
      return TransformResult.failure(path, e,
          elapsedMs: watch.elapsedMilliseconds);
    } finally {
      if (request.content != null) _provider.removeOverlay(path);
    }
  }

  /// Read-only. Classifies the constructor at [request] from the AST.
  /// Never writes, and never returns edits.
  Future<InspectResult> inspect(InspectRequest request) async {
    final watch = Stopwatch()..start();
    final path = p.normalize(p.absolute(request.file));
    try {
      final opened = await _open(
        path: path,
        offset: request.offset,
        line: request.line,
        column: request.column,
        expectedSha256: request.expectedSha256,
        workspaceRoot: request.workspaceRoot,
        contentOverride: request.content,
      );
      return inspectResolved(
        path: opened.path,
        content: opened.content,
        sha: opened.sha,
        resolved: opened.resolved,
        offset: opened.offset,
        elapsedMs: watch.elapsedMilliseconds,
      );
    } on EngineException catch (e) {
      return InspectResult.failure(path, e,
          elapsedMs: watch.elapsedMilliseconds);
    } finally {
      if (request.content != null) _provider.removeOverlay(path);
    }
  }

  /// Every colour token of the package holding [file] (Phase 7 S3). How often
  /// each is used is in [projectSymbols]. Read-only.
  Map<String, Object?> tokens(String file) {
    final root = packageRootOf(p.normalize(p.absolute(file)));
    if (root == null) {
      return {'ok': false, 'error': {'code': ErrorCode.fileNotFound, 'message': 'no pubspec.yaml above $file'}};
    }
    final list = listColorTokens(root);
    return {
      'ok': true,
      'tokens': [
        for (final t in list) t.toJson(),
      ],
    };
  }

  /// Read-only: the `@Preview` function that returns the widget at [request],
  /// its annotation (cell properties) and the component's parameters with the
  /// preview's arguments (Phase 7 S5).
  Future<Map<String, Object?>> preview(InspectRequest request) async {
    final path = p.normalize(p.absolute(request.file));
    try {
      final opened = await _open(
        path: path,
        offset: request.offset,
        line: request.line,
        column: request.column,
        workspaceRoot: request.workspaceRoot,
        contentOverride: request.content,
      );
      final widget = WidgetLocator.run(opened.resolved.unit, opened.offset).creation;
      if (widget == null) {
        throw const EngineException(ErrorCode.noWidgetAtLocation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
      }
      final info = describePreview(widget, EditContext(opened.content), opened.resolved.lineInfo);
      for (final parameter in info['parameters'] as List<Map<String, Object?>>) {
        final p = parameterOf(widget, parameter['name'] as String);
        if (p == null || !p.isNamed) continue;
        final samples = await _samplesFor(widget, p, opened);
        if (samples.isEmpty) continue;
        parameter
          ..remove('reason')
          ..addAll({
            'kind': 'object',
            'editable': true,
            'samples': [for (final s in samples) {'code': s.code, 'label': s.label, 'library': s.library}],
          });
      }
      return {
        'ok': true,
        'file': path,
        'sourceSha256': opened.sha,
        ...info,
      };
    } on EngineException catch (e) {
      return {'ok': false, 'file': path, 'error': e.toJson()};
    } finally {
      if (request.content != null) _provider.removeOverlay(path);
    }
  }

  /// The project's own objects that can be passed for [p] of [widget], from
  /// the files under `lib/` that name its class.
  Future<List<Sample>> _samplesFor(InstanceCreationExpression widget, FormalParameterElement p, OpenedUnit opened) async {
    final wanted = sampleType(p.type);
    if (wanted == null) return const [];
    final item = wanted.isDartCoreList ? wanted.typeArguments.single : wanted;
    final root = _packageRoot(opened.path);
    final files = filesMentioning(root, item.element!.name!, exclude: '')
      ..removeWhere((f) => f.endsWith('.previews.dart'))
      ..sort();
    // They may have changed on disk since this context last read them.
    for (final f in files) {
      if (!_samePath(f, opened.path)) opened.context.changeFile(f);
    }
    await opened.context.applyPendingFileChanges();
    final out = <Sample>[];
    for (final f in files) {
      final unit = await opened.context.currentSession.getUnitElement(f);
      if (unit is! UnitElementResult) continue;
      final library = unit.fragment.element;
      // A part's constants are found with its library.
      if (!_samePath(library.firstFragment.source.fullName, f)) continue;
      out.addAll(samplesIn(library, wanted, constant: needsConstant(widget)));
      if (out.length >= maxSamples) break;
    }
    return out.take(maxSamples).toList();
  }

  /// The `Icons` constant names of the Flutter SDK the project uses, read
  /// from the class the `Icon(Icons.x)` at [request] refers to. Read-only.
  Future<Map<String, Object?>> iconNames(InspectRequest request) async {
    final path = p.normalize(p.absolute(request.file));
    try {
      final opened = await _open(
        path: path,
        offset: request.offset,
        line: request.line,
        column: request.column,
        workspaceRoot: request.workspaceRoot,
        contentOverride: request.content,
      );
      final widget = WidgetLocator.run(opened.resolved.unit, opened.offset).creation;
      final icons = widget == null ? null : iconsClassOf(iconGlyphArgument(widget));
      if (icons == null) {
        throw const EngineException(ErrorCode.unsupportedOperation, 'This icon is not one from Flutter\'s Icons list. Change it in the code.');
      }
      return {'ok': true, 'library': icons.library.uri.toString(), 'names': iconConstantNames(icons)};
    } on EngineException catch (e) {
      return {'ok': false, 'error': {'code': e.code, 'message': e.message}};
    } finally {
      if (request.content != null) _provider.removeOverlay(path);
    }
  }

  /// Every `.dart` file under `lib/` of the package at [root], resolved as it
  /// is on disk now.
  Future<List<ResolvedUnitResult>> _resolveLib(String root) async {
    final lib = Directory(p.join(root, 'lib'));
    if (!lib.existsSync()) return const [];
    Future<List<ResolvedUnitResult>> resolveAll() async {
      final collection = _collections[root] ??= AnalysisContextCollection(
          includedPaths: [root], resourceProvider: _provider, sdkPath: sdkPath);
      final files = [
        for (final f in lib.listSync(recursive: true, followLinks: false))
          if (f is File && f.path.endsWith('.dart')) p.normalize(f.path),
      ]..sort();
      if (files.isEmpty) return const [];
      final context = collection.contextFor(files.first);
      // Files may have changed on disk since the context last read them.
      for (final f in files) {
        context.changeFile(f);
      }
      await context.applyPendingFileChanges();
      final units = <ResolvedUnitResult>[];
      for (final f in files) {
        final r = await context.currentSession.getResolvedUnit(f);
        if (r is DisposedAnalysisContextResult) throw r;
        if (r is ResolvedUnitResult) units.add(r);
      }
      return units;
    }

    try {
      return await resolveAll();
    } on DisposedAnalysisContextResult {
      await _collections.remove(root)?.dispose();
      return resolveAll();
    }
  }

  /// Read-only index of [packageRoot]'s own widgets, screens and colour
  /// tokens (sidebar, Studio S4). Resolves every `.dart` file under `lib/`
  /// in the package's warm analysis context; never writes.
  Future<Map<String, Object?>> projectSymbols(String packageRoot, {String? workspaceRoot}) async {
    final watch = Stopwatch()..start();
    final root = p.normalize(p.absolute(packageRoot));
    try {
      if (!File(p.join(root, 'pubspec.yaml')).existsSync()) {
        throw EngineException(ErrorCode.fileNotFound, 'No Flutter app was found in ${p.basename(root)}. Open the folder that has its pubspec.yaml.');
      }
      if (workspaceRoot case final ws?) {
        final w = p.normalize(p.absolute(ws));
        if (!p.equals(w, root) && !p.isWithin(w, root)) {
          throw EngineException(ErrorCode.outsideWorkspace, '${p.basename(root)} is not in the folder that is open. Open its folder first.');
        }
      }
      final units = await _resolveLib(root);
      final pubspec = File(p.join(root, 'pubspec.yaml')).readAsStringSync();
      final name = RegExp(r'^name:\s*([A-Za-z0-9_]+)', multiLine: true).firstMatch(pubspec)?.group(1);
      return indexUnits(
        packageRoot: root,
        packageName: name,
        units: units,
        elapsedMs: watch.elapsedMilliseconds,
      ).toJson();
    } on EngineException catch (e) {
      return {'ok': false, 'error': e.toJson()};
    }
  }

  /// The package's own widget classes under `lib/` (Phase 7 S6), each with
  /// the call an insert writes or the reason it can't be inserted. Public,
  /// concrete widget classes only; read-only.
  Future<Map<String, Object?>> components({required String packageRoot, String? workspaceRoot}) async {
    try {
      final root = p.normalize(p.absolute(packageRoot));
      if (workspaceRoot != null) {
        // p.equals / p.isWithin ignore case on Windows (`C:` vs `c:` from VS Code).
        final ws = p.normalize(p.absolute(workspaceRoot));
        if (!p.equals(ws, root) && !p.isWithin(ws, root)) {
          throw EngineException(ErrorCode.outsideWorkspace, '${p.basename(root)} is not in the folder that is open. Open its folder first.');
        }
      }
      final lib = Directory(p.join(root, 'lib'));
      if (!File(p.join(root, 'pubspec.yaml')).existsSync() || !lib.existsSync()) {
        throw EngineException(ErrorCode.fileNotFound, 'No app code was found in ${p.basename(root)}. Open the folder that has its pubspec.yaml and lib folder.');
      }
      final files = [
        for (final e in lib.listSync(recursive: true, followLinks: false))
          if (e is File && e.path.endsWith('.dart')) p.normalize(e.path),
      ]..sort();
      final collection = _collections[root] ??= AnalysisContextCollection(
          includedPaths: [root], resourceProvider: _provider, sdkPath: sdkPath);
      final out = <Map<String, Object?>>[];
      for (final path in files.take(2000)) {
        final content = File(path).readAsStringSync();
        if (isGeneratedFile(path, content)) continue;
        final result = await collection.contextFor(path).currentSession.getUnitElement(path);
        if (result is! UnitElementResult) continue;
        for (final fragment in result.fragment.classes) {
          final cls = fragment.element;
          if (cls.isPrivate || cls.isAbstract || !isWidgetClass(cls)) continue;
          String? snippet;
          String? reason;
          try {
            final call = componentCall(cls);
            snippet = componentSource(call, prefix: call.constable ? 'const ' : '');
          } on EngineException catch (e) {
            reason = e.message;
          }
          out.add({
            'className': cls.name,
            'libraryUri': cls.library.uri.toString(),
            'file': path,
            'line': result.lineInfo.getLocation(fragment.nameOffset ?? 0).lineNumber,
            'superclass': widgetSuperclassOf(cls),
            'snippet': ?snippet,
            'reason': ?reason,
          });
        }
      }
      out.sort((a, b) => (a['className'] as String).compareTo(b['className'] as String));
      return {'ok': true, 'components': out};
    } on EngineException catch (e) {
      return {'ok': false, 'error': {'code': e.code, 'message': e.message}};
    }
  }

  Future<TransformResult> _compute(TransformRequest request, String path) async {
    final watch = Stopwatch()..start();
    final opened = await _open(
      path: path,
      offset: request.offset,
      line: request.line,
      column: request.column,
      expectedSha256: request.expectedSha256,
      workspaceRoot: request.workspaceRoot,
      contentOverride: request.content,
    );
    final content = opened.content;
    final sha = opened.sha;
    final resolved = opened.resolved;
    final context = opened.context;
    final provider = _provider;
    final lineInfo = resolved.lineInfo;
    final offset = opened.offset;

    // Phase 7 S3: a token's value is edited at its definition, not at a widget.
    if (request.operation case SetTokenValue(:final token, :final literal)) {
      final found = findColorToken(packageRootOf(path) ?? p.dirname(path), token);
      if (!p.equals(found.file, path)) {
        throw EngineException(ErrorCode.invalidRequest, 'The colour $token is now in ${p.basename(found.file)}. Press Refresh, then try again.');
      }
      final edit = tokenValueEdit(found, literal, content);
      final edits = edit.replacement == found.valueText ? const <SourceEdit>[] : [edit];
      final newContent = applyEdits(content, edits);
      final loc = lineInfo.getLocation(found.valueOffset);
      return TransformResult.success(
        file: path,
        sourceSha256: sha,
        target: TransformTarget('Color', 'dart:ui', found.valueOffset, loc.lineNumber, loc.columnNumber,
            content.substring(lineInfo.getOffsetOfLine(loc.lineNumber - 1)).split(RegExp(r'\r?\n')).first.trim()),
        edits: edits,
        originalContent: content,
        newContent: newContent,
        errorsBefore: 0,
        errorsAfter: 0,
        elapsedMs: watch.elapsedMilliseconds,
      );
    }

    if (request.operation case LinkColor(:final token)) return _linkColor(token, opened, watch);

    final located = WidgetLocator.run(resolved.unit, offset);
    final widget = located.creation;
    if (widget == null) {
      if (located.unresolvedInvocation case final call?) {
        throw EngineException(ErrorCode.unresolvedWidget,
            'Dart does not know `${call.methodName.name}`. Check the imports at the top of the file, or run `flutter pub get`.');
      }
      throw const EngineException(ErrorCode.noWidgetAtLocation,
          'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
    }

    final type = FlutterType.ofExpression(widget);
    if (type == null) {
      throw const EngineException(
          ErrorCode.unresolvedWidget, 'Dart does not know this widget. Check the imports at the top of the file, or run `flutter pub get`.');
    }
    final op = request.operation;
    // Preview operations edit the @Preview function around any widget (Phase 7 S5).
    final isPreviewOp = op is PreviewOperation;
    if (op is SetComponentValue) {
      if (!isProjectComponent(widget, path)) {
        throw EngineException(ErrorCode.unsupportedWidget, '${type.name} is not one of your own components. Change its values in the code.');
      }
    } else if (!isPreviewOp && op is! ComponentOperation && (!type.isFlutter || !supportedWidgets.containsKey(type.name))) {
      throw EngineException(
        ErrorCode.unsupportedWidget,
        noEditsReason(type),
      );
    }

    final syntaxErrors =
        parseString(content: content, path: path, throwIfDiagnostics: false)
            .errors;
    if (syntaxErrors.any((d) =>
        d.offset >= widget.offset && d.offset <= widget.end)) {
      throw EngineException(ErrorCode.syntaxErrorAtTarget,
          'The code of this ${type.name} has a typing error. Fix it in the editor, then try again.');
    }

    if (op is ComponentOperation) {
      return _computeComponent(op, opened, widget, type, watch);
    }

    final ctx = EditContext(content, path: path);
    final List<SourceEdit> edits;
    int? focusOffsetAfter;
    String? expanded;
    var notes = const <String>[];
    if (!isPreviewOp && op is! SetComponentValue) checkOperationAllowed(type.name, op is SeveralWidgets ? op.each : op);
    switch (op) {
      case SetComponentValue(:final name, :final value):
        edits = setArgument(widget, name, value, ctx, positional: true);
      case PreviewOperation():
        final sample = await _sampleFor(widget, op, opened, ctx);
        final changed = transformPreview(widget, op, resolved.unit, ctx, constantObject: sample.constant);
        edits = [...sample.imports, ...changed.edits];
        focusOffsetAfter = changed.focusOffsetAfter;
      case ReorderChild():
        final reordered = reorderChild(widget, type.name, resolved.unit,
            _childOffset(op.childOffset, op.childLine, op.childColumn, lineInfo, content), op, ctx);
        edits = reordered.edits;
        focusOffsetAfter = reordered.childOffsetAfter;
      case MoveWidget():
        final moved = moveWidget(widget, type.name, resolved.unit,
            _childOffset(op.childOffset, op.childLine, op.childColumn, lineInfo, content), op, ctx);
        edits = moved.edits;
        focusOffsetAfter = moved.focusOffsetAfter;
      case SetVisible() || SetOpacity():
        final wrapped = setWrapperValue(widget, type.name, op, ctx);
        edits = wrapped.edits;
        focusOffsetAfter = wrapped.focusOffsetAfter;
      case DeleteWidget():
        final deleted = deleteWidget(widget, ctx);
        edits = deleted.edits;
        focusOffsetAfter = deleted.focusOffsetAfter;
      case SeveralWidgets():
        final widgets = [
          widget,
          for (final at in op.siblings)
            _siblingAt(_childOffset(null, at.line, at.column, lineInfo, content), op, resolved.unit, syntaxErrors),
        ];
        final changed = switch (op) {
          DeleteWidgets() => deleteWidgets(widgets, ctx),
          WrapWidgets() => wrapWidgets(widgets, op, ctx),
        };
        edits = changed.edits;
        focusOffsetAfter = changed.focusOffsetAfter;
      case UnwrapWidget():
        final unwrapped = unwrapWidget(widget, type.name, ctx);
        edits = unwrapped.edits;
        focusOffsetAfter = unwrapped.focusOffsetAfter;
      case WrapWidget():
        final wrapped = wrapWidget(widget, op, ctx);
        edits = wrapped.edits;
        focusOffsetAfter = wrapped.focusOffsetAfter;
      case InsertWidget(template: InsertWidget.component):
        final inserted = await insertComponent(
            widget, type.name, op, resolved, _packageRoot(path), ctx);
        edits = inserted.edits;
        focusOffsetAfter = inserted.focusOffsetAfter;
      case InsertWidget():
        final inserted = insertWidget(widget, type.name, op, resolved.unit, ctx);
        edits = inserted.edits;
        focusOffsetAfter = inserted.focusOffsetAfter;
      case SetColor() || SetBorder() || SetShadow() when tokenWrittenBy(op) != null:
        // Phase 7 S3: a colour token, plus its import when the file lacks it.
        final found = findColorToken(packageRootOf(path) ?? p.dirname(path), tokenWrittenBy(op)!);
        final changes = transformWidget(widget, type.name, op, ctx);
        final import = changes.isEmpty ? null : tokenImport(found, resolved.unit, path, _packageRoot(path), ctx);
        edits = [if (import != null) import, ...changes];
        if (import != null) focusOffsetAfter = widget.offset + import.replacement.length;
      case SetSpacing(:final value):
        final spaced = setGap(widget, type.name, value, ctx);
        edits = spaced.edits;
        notes = spaced.notes;
      case SetDimension() || SetSize():
        final sized = changeSize(widget, type.name, op, ctx);
        edits = sized.edits;
        focusOffsetAfter = sized.focusOffsetAfter;
        expanded = sized.expanded;
      default:
        edits = transformWidget(widget, type.name, op, ctx);
    }
    final formatted = _formatter.format(content, edits, resolved.unit, CodeStyle.of(resolved),
        expanded != null ? EditScope.structure : _formatScope(op, edits));
    final newContent = formatted.content;

    final newSyntaxErrors = parseString(
            content: newContent, path: path, throwIfDiagnostics: false)
        .errors;
    if (newSyntaxErrors.length > syntaxErrors.length) {
      throw EngineException(ErrorCode.validationFailed,
          wouldBreak(newSyntaxErrors.first.message));
    }

    int errorCount(List<Diagnostic> ds) =>
        ds.where((d) => d.severity == Severity.error).length;
    final errorsBefore = errorCount(resolved.diagnostics);
    var errorsAfter = errorsBefore;
    CompilationUnit? unitAfter;
    if (validateSemantics && edits.isNotEmpty) {
      final SomeResolvedUnitResult after;
      provider.setOverlay(path,
          content: newContent,
          modificationStamp: DateTime.now().microsecondsSinceEpoch);
      try {
        context.changeFile(path);
        await context.applyPendingFileChanges();
        after = await context.currentSession.getResolvedUnit(path);
      } finally {
        provider.removeOverlay(path);
        context.changeFile(path);
        await context.applyPendingFileChanges();
      }
      if (after is ResolvedUnitResult) {
        unitAfter = after.unit;
        errorsAfter = errorCount(after.diagnostics);
        if (errorsAfter > errorsBefore) {
          final first =
              after.diagnostics.firstWhere((d) => d.severity == Severity.error);
          throw EngineException(ErrorCode.validationFailed,
              wouldBreak(first.message));
        }
      }
    }

    final loc = lineInfo.getLocation(widget.offset);
    final firstLine = content
        .substring(widget.offset, widget.end)
        .split(RegExp(r'\r?\n'))
        .first;
    final focus = focusOffsetAfter == null ? null : _selectAt(newContent, edits.isEmpty ? resolved.unit : unitAfter, formatted.map(focusOffsetAfter));
    return TransformResult.success(
      file: path,
      sourceSha256: sha,
      target: TransformTarget(type.name, type.libraryUri, widget.offset,
          loc.lineNumber, loc.columnNumber, firstLine),
      edits: formatted.edits,
      originalContent: content,
      newContent: newContent,
      errorsBefore: errorsBefore,
      errorsAfter: errorsAfter,
      elapsedMs: watch.elapsedMilliseconds,
      selectAfter: focus,
      expanded: expanded,
      notes: notes,
    );
  }

  /// The import a sample needs in the previews file and whether it is a
  /// constant, once it is known to be there.
  Future<({List<SourceEdit> imports, bool constant})> _sampleFor(
      InstanceCreationExpression widget, PreviewOperation op, OpenedUnit opened, EditContext ctx) async {
    if (op case SetPreviewArgument(:final name, value: PreviewValue(kind: 'object', value: final code, :final library))) {
      final p = parameterOf(widget, name);
      final samples = p == null ? const <Sample>[] : await _samplesFor(widget, p, opened);
      final sample = samples.where((s) => s.code == code && s.library == library).firstOrNull;
      if (sample == null) {
        throw EngineException(ErrorCode.invalidOperation, '$code is not in your app\'s code any more. Press Refresh, then pick another one.');
      }
      final written = (code as String).split(RegExp(r'[.\[]')).first;
      final uri = importNeeded((name: written, element: sample.element), opened.resolved, _packageRoot(opened.path));
      return (imports: [if (uri != null) addImport(opened.resolved.unit, uri, ctx)], constant: sample.constant);
    }
    return (imports: const <SourceEdit>[], constant: false);
  }

  /// Replaces every colour of the package that has the value of [token] and
  /// is written out, in all files at once.
  Future<TransformResult> _linkColor(String token, OpenedUnit opened, Stopwatch watch) async {
    final path = opened.path;
    final root = _packageRoot(path);
    final found = findColorToken(root, token);
    final units = await _resolveLib(root);
    final colors = indexUnits(packageRoot: root, packageName: null, units: units, elapsedMs: 0).colors;
    final color = colors.where((c) => c.name == token && p.equals(c.location.file, found.file)).firstOrNull;
    final byFile = <String, List<ColorCopy>>{};
    for (final c in color?.copies ?? const <ColorCopy>[]) {
      (byFile[p.normalize(c.location.file)] ??= []).add(c);
    }
    if (!byFile.containsKey(path)) {
      throw EngineException(ErrorCode.invalidOperation, 'The copies of $token changed in the code meanwhile. Press Refresh, then try again.');
    }
    final before = {for (final u in units) p.normalize(u.path): u};
    int errorCount(ResolvedUnitResult u) => u.diagnostics.where((d) => d.severity == Severity.error).length;
    final changes = <FileChange>[];
    for (final MapEntry(key: file, value: copies) in byFile.entries) {
      final unit = before[file]!;
      final ctx = EditContext(unit.content, path: file);
      final edits = [
        ?tokenImport(found, unit.unit, file, root, ctx),
        for (final c in copies) SourceEdit(c.offset, c.length, token),
      ]..sort((a, b) => a.offset.compareTo(b.offset));
      final laidOut = _formatter.format(unit.content, edits, unit.unit, CodeStyle.of(unit), EditScope.property);
      changes.add(FileChange(path: file, original: unit.content, edits: laidOut.edits));
    }
    final main = changes.firstWhere((c) => c.path == path);
    final context = opened.context;
    var errorsAfter = 0;
    try {
      for (final c in changes) {
        _provider.setOverlay(c.path, content: c.newContent, modificationStamp: DateTime.now().microsecondsSinceEpoch);
        context.changeFile(c.path);
      }
      await context.applyPendingFileChanges();
      for (final c in changes) {
        final after = await context.currentSession.getResolvedUnit(c.path);
        if (after is! ResolvedUnitResult) continue;
        final errors = errorCount(after);
        if (c == main) errorsAfter = errors;
        if (errors > errorCount(before[c.path]!)) {
          final first = after.diagnostics.firstWhere((d) => d.severity == Severity.error);
          throw EngineException(ErrorCode.validationFailed, wouldBreak(first.message, p.basename(c.path)));
        }
      }
    } finally {
      for (final c in changes) {
        _provider.removeOverlay(c.path);
        context.changeFile(c.path);
      }
      await context.applyPendingFileChanges();
    }
    final first = byFile[path]!.first;
    return TransformResult.success(
      file: path,
      sourceSha256: opened.sha,
      target: TransformTarget('Color', 'dart:ui', first.offset, first.location.line, first.location.column, first.text),
      edits: main.edits,
      originalContent: opened.content,
      newContent: main.newContent,
      errorsBefore: errorCount(before[path]!),
      errorsAfter: errorsAfter,
      elapsedMs: watch.elapsedMilliseconds,
      otherFiles: [for (final c in changes) if (c != main) c],
      callSites: byFile.values.fold<int>(0, (n, c) => n + c.length),
    );
  }

  /// Create component / Add parameter (Phase 7 S7): edits in this file plus
  /// other files, all validated together against the analyzer.
  Future<TransformResult> _computeComponent(
      ComponentOperation op, OpenedUnit opened, InstanceCreationExpression widget, FlutterType type, Stopwatch watch) async {
    final path = opened.path;
    final content = opened.content;
    final resolved = opened.resolved;
    final context = opened.context;
    final ctx = EditContext(content);
    final root = _packageRoot(path);
    final List<SourceEdit> edits;
    final others = <FileChange>[];
    final notes = <String>[];
    int? callSites, previewSites;
    switch (op) {
      case ExtractWidget(:final name):
        final declares = RegExp('\\b(class|mixin|enum|typedef|extension type)\\s+${RegExp.escape(name)}\\b');
        if (declares.hasMatch(content) || filesMentioning(root, name, exclude: path).isNotEmpty) {
          throw EngineException(ErrorCode.invalidOperation, 'There is already a class called $name. Type another name.');
        }
        final server = _server ??= AnalysisServerClient(AnalysisServerClient.dartFor(sdkPath));
        edits = await server.extractWidget(
            packageRoot: root, file: path, content: content, offset: widget.offset, length: widget.length, name: name);
      case AddComponentParameter():
        final r = addParameterEdits(widget, op, resolved.unit, ctx);
        final className = r.component.name;
        final libraryUri = r.component.widgetClass.declaredFragment?.element.library.uri;
        if (libraryUri == null) {
          throw EngineException(ErrorCode.unresolvedWidget, 'Dart could not find $className. Save all files, then try again.');
        }
        final argumentText = '${op.name}: ${r.literal}';
        final here = callSiteEdits(resolved.unit, ctx, className: className, libraryUri: libraryUri, argumentText: argumentText);
        edits = [...r.edits, ...here]..sort((a, b) => a.offset.compareTo(b.offset));
        var count = here.length;
        var previews = previewCalls(resolved.unit, path, className, libraryUri);
        // The files may have changed on disk since this context last read them
        // (e.g. a previews file the editor just created): re-read them first.
        final candidates = filesMentioning(root, className, exclude: path);
        for (final file in candidates) {
          context.changeFile(file);
        }
        await context.applyPendingFileChanges();
        for (final file in candidates) {
          final unit = await context.currentSession.getResolvedUnit(file);
          if (unit is! ResolvedUnitResult) continue;
          final fileEdits = callSiteEdits(unit.unit, EditContext(unit.content),
              className: className, libraryUri: libraryUri, argumentText: argumentText);
          if (fileEdits.isEmpty) continue;
          if (isGeneratedFile(file, unit.content)) {
            throw EngineException(ErrorCode.generatedFile, '${p.basename(file)} uses $className too, and it is written by a code generator. Make this change in the code, then run the generator.');
          }
          final laidOut = _formatter.format(unit.content, fileEdits, unit.unit, CodeStyle.of(unit), EditScope.structure);
          others.add(FileChange(path: file, original: unit.content, edits: laidOut.edits));
          count += fileEdits.length;
          previews += previewCalls(unit.unit, file, className, libraryUri);
        }
        callSites = count;
        previewSites = previews;
        if (count == 0) notes.add('$className is not constructed anywhere yet; no call site was changed.');
    }
    final style = CodeStyle.of(resolved);
    final formatted = _formatter.format(content, edits, resolved.unit, style, EditScope.structure);
    final newContent = formatted.content;
    final syntaxBefore = parseString(content: content, path: path, throwIfDiagnostics: false).errors.length;
    if (parseString(content: newContent, path: path, throwIfDiagnostics: false).errors.length > syntaxBefore) {
      throw const EngineException(ErrorCode.validationFailed, 'The change would break the code, so nothing was written. Make it in the code instead.');
    }

    int errorCount(List<Diagnostic> ds) => ds.where((d) => d.severity == Severity.error).length;
    final errorsBefore = errorCount(resolved.diagnostics);
    var errorsAfter = errorsBefore;
    final overlaid = <String>[];
    CompilationUnit? unitAfter;
    void overlay(String file, String text) {
      _provider.setOverlay(file, content: text, modificationStamp: DateTime.now().microsecondsSinceEpoch);
      context.changeFile(file);
      overlaid.add(file);
    }

    Future<ResolvedUnitResult?> resolveNow(String file) async {
      await context.applyPendingFileChanges();
      final r = await context.currentSession.getResolvedUnit(file);
      return r is ResolvedUnitResult ? r : null;
    }

    try {
      final before = <String, int>{};
      for (final f in others) {
        final r = await context.currentSession.getResolvedUnit(f.path);
        before[f.path] = r is ResolvedUnitResult ? errorCount(r.diagnostics) : 0;
      }
      overlay(path, newContent);
      for (final f in others) {
        overlay(f.path, f.newContent);
      }
      final after = await resolveNow(path);
      if (after != null) {
        unitAfter = after.unit;
        errorsAfter = errorCount(after.diagnostics);
        if (errorsAfter > errorsBefore) {
          final first = after.diagnostics.firstWhere((d) => d.severity == Severity.error);
          throw EngineException(ErrorCode.validationFailed, wouldBreak(first.message));
        }
      }
      for (final f in others) {
        final r = await resolveNow(f.path);
        if (r != null && errorCount(r.diagnostics) > before[f.path]!) {
          final first = r.diagnostics.firstWhere((d) => d.severity == Severity.error);
          throw EngineException(ErrorCode.validationFailed,
              wouldBreak(first.message, p.basename(f.path)));
        }
      }
      if (op case ExtractWidget(:final name)) {
        // The default preview, with placeholders for required parameters.
        ConstructorElement? ctor;
        for (final d in after?.unit.declarations ?? const <CompilationUnitMember>[]) {
          if (d is ClassDeclaration && d.namePart.typeName.lexeme == name) {
            ctor = d.declaredFragment?.element.unnamedConstructor;
          }
        }
        final arguments = placeholderArguments(ctor);
        if (arguments == null) {
          notes.add('No preview was written: $name needs values Widgetloom cannot make up. Add one in code.');
        } else {
          final previews = _formatPreviews(
              previewsChange(componentFile: path, className: name, arguments: arguments, theme: findAppTheme(root), eol: ctx.eol),
              style);
          var previewsBefore = 0;
          if (!previews.created) {
            final r = await context.currentSession.getResolvedUnit(previews.path);
            if (r is ResolvedUnitResult) previewsBefore = errorCount(r.diagnostics);
          }
          overlay(previews.path, previews.newContent);
          final r = await resolveNow(previews.path);
          if (r != null && errorCount(r.diagnostics) > previewsBefore) {
            notes.add('No preview was written: ${r.diagnostics.firstWhere((d) => d.severity == Severity.error).message}');
          } else {
            others.add(previews);
          }
        }
      }
    } finally {
      for (final f in overlaid) {
        _provider.removeOverlay(f);
        context.changeFile(f);
      }
      await context.applyPendingFileChanges();
    }

    // Keep the selection on the edited widget (or the new component call).
    var delta = 0;
    for (final e in edits) {
      if (e.offset < widget.offset) delta += e.replacement.length - e.length;
    }
    final loc = resolved.lineInfo.getLocation(widget.offset);
    return TransformResult.success(
      file: path,
      sourceSha256: opened.sha,
      target: TransformTarget(type.name, type.libraryUri, widget.offset, loc.lineNumber, loc.columnNumber,
          content.substring(widget.offset, widget.end).split(RegExp(r'\r?\n')).first),
      edits: formatted.edits,
      originalContent: content,
      newContent: newContent,
      errorsBefore: errorsBefore,
      errorsAfter: errorsAfter,
      elapsedMs: watch.elapsedMilliseconds,
      selectAfter: _selectAt(newContent, unitAfter, formatted.map(widget.offset + delta)),
      otherFiles: others,
      notes: notes,
      callSites: callSites,
      previewSites: previewSites,
    );
  }

  /// The position the running app will report for the constructor call at
  /// [offset] of [content], whose resolved [unit] is null when it was not checked.
  static ({int line, int column}) _selectAt(String content, CompilationUnit? unit, int offset) {
    // Unchecked, the text alone still says where a `const` or `new` ends.
    final at = WidgetLocator.creationPoint(unit ?? parseString(content: content, throwIfDiagnostics: false).unit, offset);
    final loc = LineInfo.fromContent(content).getLocation(at);
    return (line: loc.lineNumber, column: loc.columnNumber);
  }

  static EditScope _formatScope(VisualOperation op, List<SourceEdit> edits) => switch (op) {
        ReorderChild() => EditScope.verbatim,
        SeveralWidgets() || WrapWidget() || UnwrapWidget() || InsertWidget() || DeleteWidget() || MoveWidget() => EditScope.structure,
        AddPreviewVariant() || AddPreviewToggle() => EditScope.structure,
        // Two edits put a wrapper around the widget or take it away; one changes its value.
        SetVisible() || SetOpacity() when edits.length > 1 => EditScope.structure,
        _ => EditScope.property,
      };

  FileChange _formatPreviews(FileChange change, CodeStyle style) {
    if (change.created) {
      final text = _formatter.formatFile(change.newContent, style);
      return FileChange(path: change.path, original: '', edits: [SourceEdit(0, 0, text)], created: true);
    }
    final unit = parseString(content: change.original, path: change.path, throwIfDiagnostics: false).unit;
    final laidOut = _formatter.format(change.original, change.edits, unit, style, EditScope.structure);
    return FileChange(path: change.path, original: change.original, edits: laidOut.edits);
  }

  /// One of the other widgets of an edit of several, checked like the first.
  static InstanceCreationExpression _siblingAt(int offset, SeveralWidgets op, CompilationUnit unit, List<Diagnostic> syntaxErrors) {
    final widget = WidgetLocator.run(unit, offset).creation;
    if (widget == null) {
      throw const EngineException(ErrorCode.noWidgetAtLocation,
          'The code moved since the app last reloaded, so one of these widgets was not found. Press Refresh, then select them again.');
    }
    final type = FlutterType.ofExpression(widget);
    if (type == null) {
      throw const EngineException(
          ErrorCode.unresolvedWidget, 'Dart does not know one of these widgets. Check the imports at the top of the file, or run `flutter pub get`.');
    }
    if (!type.isFlutter || !supportedWidgets.containsKey(type.name)) {
      throw EngineException(ErrorCode.unsupportedWidget, noEditsReason(type));
    }
    if (syntaxErrors.any((d) => d.offset >= widget.offset && d.offset <= widget.end)) {
      throw EngineException(ErrorCode.syntaxErrorAtTarget,
          'The code of this ${type.name} has a typing error. Fix it in the editor, then try again.');
    }
    checkOperationAllowed(type.name, op.each);
    return widget;
  }

  static int _childOffset(int? childOffset, int? childLine, int? childColumn, LineInfo lineInfo, String content) {
    if (childOffset case final offset?) {
      if (offset < 0 || offset > content.length) {
        throw const EngineException(
            ErrorCode.invalidOperation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
      }
      return offset;
    }
    final line = childLine!;
    if (line < 1 || line > lineInfo.lineCount) {
      throw const EngineException(
          ErrorCode.invalidOperation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.');
    }
    return lineInfo.getOffsetOfLine(line - 1) + childColumn! - 1;
  }

  /// Writes a successful [result] to disk if the file still matches the
  /// content it was computed against. Returns the edits that undo it.
  ///
  /// The write is atomic (temp file + rename), so a failure leaves the
  /// original file untouched.
  static List<SourceEdit> applyToDisk(TransformResult result) {
    if (!result.ok) {
      throw StateError('cannot apply a failed transform: ${result.error}');
    }
    final file = File(result.file);
    final current = file.readAsStringSync();
    if (sha256Of(current) != result.sourceSha256) {
      throw const EngineException(ErrorCode.staleSource,
          'The file changed while this was being worked out. Try again.');
    }
    final tmp = File('${result.file}.fc-tmp');
    tmp.writeAsStringSync(result.newContent!, flush: true);
    tmp.renameSync(result.file);
    return reverseEdits(current, result.edits);
  }
}
