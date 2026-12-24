import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';

import 'chrome_picture.dart';
import 'flutter_daemon.dart';
import 'inspector.dart';
import 'live_values.dart';
import 'records.dart';

const companionProtocolVersion = 16;

/// JSON-RPC error codes (spec range + one application range).
abstract final class RpcError {
  static const parseError = -32700;
  static const invalidRequest = -32600;
  static const methodNotFound = -32601;
  static const invalidParams = -32602;
  static const internal = -32603;
  static const noSession = -32001;
  static const sessionFailed = -32002;
}

class RpcException implements Exception {
  RpcException(this.code, this.message);
  final int code;
  final String message;
}

/// The Widgetloom companion: one long-lived process that the IDE extension
/// talks to with newline-delimited JSON-RPC 2.0 on stdio.
///
/// It owns the warm analysis contexts (first edit ~11 s, later ~1 s), the
/// `flutter run --machine` session and the inspector connection.
/// The restart worked but the app drew nothing: almost always because it is not in front on the device.
const noFrameAfterRestart = 'restarted, but the app drew no frame within 30 s. It is probably not in front on the device '
    '(another app or the lock screen is). Bring it to the front, then press Refresh.';

/// The app's process ended while Widgetloom reconnected after a restart.
const appStoppedDuringRestart = 'the app stopped during the restart. On Android this happens when the app is not in front: '
    'the system freezes or closes background debug apps. Start it again with the app in front.';

/// The restart worked but the app stopped answering the VM service (frozen in the background).
const appNotAnsweringAfterRestart = 'restarted, but the app is not answering. It is probably not in front on the device '
    '(Android pauses background debug apps). Bring it to the front, then press Refresh.';

/// A started app that draws nothing for this long is given up on.
const firstPictureTimeout = Duration(minutes: 5);

const noFirstPicture = 'the app showed no picture for 5 minutes. If its window was minimised, or another app was in front, '
    'start it again and keep it visible.';

const noAnswerDuringStart = 'the app stopped answering before it showed a picture. It was probably closed. Start it again.';

class Companion {
  Companion({
    required Stream<List<int>> input,
    required this.output,
    this.dartSdkPath,
    this.flutterExecutable,
  })  : _input = input,
        _engine = TransformEngine(sdkPath: dartSdkPath);

  final Stream<List<int>> _input;
  final StringSink output;
  final String? dartSdkPath;
  final String? flutterExecutable;
  final TransformEngine _engine;
  final _classes = ProjectClassIndex();

  FlutterRunSession? _session;

  /// Completed to stop the start that is under way.
  Completer<void>? _cancelStart;
  InspectorClient? _inspector;
  final _shutdown = Completer<void>();
  final _inflight = <Future<void>>{};

  /// Serves until stdin closes or `shutdown` is called.
  Future<void> serve() async {
    final sub = _input
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen((line) {
      final pending = _onLine(line);
      _inflight.add(pending);
      pending.whenComplete(() => _inflight.remove(pending));
    }, onDone: () {
      if (!_shutdown.isCompleted) _shutdown.complete();
    });
    await _shutdown.future;
    await sub.cancel();
    // A start can take minutes: don't wait for it.
    _stopStart();
    while (_inflight.isNotEmpty) {
      await Future.wait(_inflight.toList());
    }
    await _dispose();
  }

  void _send(Map<String, Object?> message) {
    output.writeln(jsonEncode({'jsonrpc': '2.0', ...message}));
  }

  void notify(String method, Map<String, Object?> params) =>
      _send({'method': method, 'params': params});

  Future<void> _onLine(String line) async {
    if (line.trim().isEmpty) return;
    Object? id;
    try {
      final msg = jsonDecode(line);
      if (msg is! Map || msg['method'] is! String) {
        throw RpcException(RpcError.invalidRequest, 'not a JSON-RPC request');
      }
      id = msg['id'];
      final params = msg['params'];
      final result = await _dispatch(msg['method'] as String,
          params is Map ? params.cast<String, Object?>() : const {});
      if (id != null) _send({'id': id, 'result': result});
    } on FormatException catch (e) {
      _send({
        'id': null,
        'error': {'code': RpcError.parseError, 'message': e.message},
      });
    } on RpcException catch (e) {
      _send({
        'id': id,
        'error': {'code': e.code, 'message': e.message},
      });
    } catch (e, st) {
      stderr.writeln('companion: $e\n$st');
      _send({
        'id': id,
        'error': {'code': RpcError.internal, 'message': '$e'},
      });
    }
  }

  Future<Object?> _dispatch(String method, Map<String, Object?> p) async {
    switch (method) {
      case 'initialize':
        return {
          'protocolVersion': companionProtocolVersion,
          'dartVersion': Platform.version,
          'dartSdkPath': dartSdkPath,
          'supportedWidgets': {
            for (final e in supportedWidgets.entries) e.key: e.value.toList(),
          },
        };
      case 'shutdown':
        if (!_shutdown.isCompleted) _shutdown.complete();
        return null;
      case 'engine.compute':
        final request = _parse(() => TransformRequest.fromJson(p));
        return _serialized(() async => (await _engine.compute(request)).toJson());
      case 'engine.inspect':
        final request = _parse(() => InspectRequest.fromJson(p));
        return _serialized(() async => (await _engine.inspect(request)).toJson());
      case 'engine.preview':
        final request = _parse(() => InspectRequest.fromJson(p));
        return _serialized(() async => _engine.preview(request));
      case 'engine.iconNames':
        final request = _parse(() => InspectRequest.fromJson(p));
        return _serialized(() async => _engine.iconNames(request));
      case 'engine.tokens':
        final file = _string(p, 'file');
        return _serialized(() async => _engine.tokens(file));
      case 'engine.projectSymbols':
        final root = _string(p, 'packageRoot');
        final workspace = p['workspaceRoot'] as String?;
        return _serialized(() => _engine.projectSymbols(root, workspaceRoot: workspace));
      case 'engine.components':
        final root = p['packageRoot'];
        final workspace = p['workspaceRoot'];
        if (root is! String || (workspace != null && workspace is! String)) {
          throw RpcException(RpcError.invalidParams, 'engine.components needs "packageRoot"');
        }
        return _serialized(() => _engine.components(packageRoot: root, workspaceRoot: workspace as String?));
      case 'devices.list':
        return _listDevices();
      case 'session.start':
        return _startSession(
          _string(p, 'projectDir'),
          _string(p, 'deviceId'),
          p['target'] as String? ?? 'lib/main.dart',
        );
      case 'session.attach':
        return _attach(_string(p, 'wsUri'));
      case 'session.stop':
        await _stopSession();
        return null;
      case 'session.status':
        return _status();
      case 'session.hotReload':
        return _hotReload();
      case 'session.hotRestart':
        return _hotRestart();
      case 'inspector.tree':
        return _tree();
      case 'inspector.layout':
        final layout = await _requireInspector().layout(_string(p, 'runtimeId'));
        return {'size': layout['size'], 'constraints': layout['constraints']};
      case 'inspector.screenshot':
        return _screenshot(p['runtimeId'] as String?,
            (p['pixelRatio'] as num?)?.toDouble() ?? 2);
      case 'inspector.properties':
        final runtimeId = _string(p, 'runtimeId');
        final inspector = _requireInspector();
        return {
          'properties': await inspector.properties(runtimeId),
          'textDirection': await inspector.textDirection(runtimeId),
          if (await inspector.textStyle(runtimeId) case final text?) 'text': text,
        };
      case 'inspector.tap':
        final x = p['x'], y = p['y'];
        if (x is! num || y is! num) throw RpcException(RpcError.invalidParams, 'x and y must be numbers');
        await _requireInspector().tap(x.toDouble(), y.toDouble());
        return null;
      case 'inspector.tabRoute':
        final own = p['own'];
        if (own is! List || own.length > 5000 || own.any((n) => n is! String)) {
          throw RpcException(RpcError.invalidParams, 'own must be a list of class names');
        }
        try {
          final r = await _requireInspector().tabRoute(
              runtimeId: p['runtimeId'] as String?, className: _string(p, 'className'), own: own.cast<String>());
          return r.why == null ? {'x': r.x, 'y': r.y} : {'why': r.why};
        } on ArgumentError catch (e) {
          throw RpcException(RpcError.invalidParams, '$e');
        }
      case 'inspector.appState':
        return _stateJson(await _requireInspector().appState());
      case 'inspector.fill':
        return {
          'facts': [
            for (final f in await _requireInspector().fillFacts(_ids(p['runtimeIds'])))
              f == null
                  ? null
                  : {
                      'width': f.width,
                      'height': f.height,
                      if (f.flexAxis != null) 'flexAxis': f.flexAxis,
                      if (f.flexAxis != null) 'flexBounded': f.flexBounded,
                    },
          ],
        };
      case 'inspector.overflows':
        return {'pixels': await _requireInspector().overflows(_ids(p['runtimeIds']))};
      case 'inspector.rects':
        return _rects(p['runtimeIds']);
      case 'inspector.live':
        return _showLive(p['values']);
      case 'inspector.setSelectMode':
        final enabled = p['enabled'];
        if (enabled is! bool) {
          throw RpcException(RpcError.invalidParams, 'missing bool "enabled"');
        }
        return {'enabled': await _requireInspector().setSelectMode(enabled)};
      default:
        throw RpcException(RpcError.methodNotFound, 'unknown method $method');
    }
  }

  /// The analysis context is not safe under interleaved changeFile/resolve.
  Future<void> _engineQueue = Future.value();

  Future<T> _serialized<T>(Future<T> Function() f) {
    final result = _engineQueue.then((_) => f());
    _engineQueue = result.then((_) {}, onError: (_) {});
    return result;
  }

  T _parse<T>(T Function() f) {
    try {
      return f();
    } on EngineException catch (e) {
      throw RpcException(RpcError.invalidParams, '${e.code}: ${e.message}');
    } on TypeError catch (e) {
      throw RpcException(RpcError.invalidParams, '$e');
    }
  }

  String _string(Map<String, Object?> p, String key) {
    final v = p[key];
    if (v is! String || v.isEmpty) {
      throw RpcException(RpcError.invalidParams, 'missing string "$key"');
    }
    return v;
  }

  InspectorClient _requireInspector() =>
      _inspector ??
      (throw RpcException(RpcError.noSession,
          'no app connected; run "Start Flutter App" or "Connect"'));

  Map<String, Object?> _status() => {
        'connected': _inspector != null,
        'mode': _session != null
            ? 'launched'
            : (_inspector != null ? 'attached' : 'none'),
        if (_session case final s?) 'appId': s.appId,
        if (_session case final s?) 'deviceId': s.deviceId,
      };

  Future<List<Object?>> _listDevices() async {
    final r = await Process.run(
      flutterExecutable ?? (Platform.isWindows ? 'flutter.bat' : 'flutter'),
      ['devices', '--machine'],
      runInShell: Platform.isWindows,
    );
    final text = '${r.stdout}';
    final start = text.indexOf('[');
    if (r.exitCode != 0 || start < 0) {
      throw RpcException(
          RpcError.sessionFailed, 'flutter devices failed: ${r.stderr}');
    }
    return (jsonDecode(text.substring(start)) as List)
        .map((d) => {
              'id': d['id'],
              'name': d['name'],
              'platform': d['targetPlatform'],
              'emulator': d['emulator'],
            })
        .toList();
  }

  Future<Map<String, Object?>> _startSession(
      String projectDir, String deviceId, String target) async {
    await _stopSession();
    final cancel = _cancelStart = Completer<void>();
    FlutterRunSession? session;
    try {
      session = await FlutterRunSession.start(
        projectDir: projectDir,
        deviceId: deviceId,
        target: target,
        flutterExecutable: flutterExecutable,
        cancel: cancel.future,
        log: (line) => stderr.writeln(line),
        onEvent: (e) {
          final event = e['event'];
          final params = e['params'] as Map?;
          final message = params?['log'] ?? params?['message'];
          switch (event) {
            case 'app.log' || 'app.progress':
              notify('session.log', {'event': event, 'message': message});
            // The other steps of a start, which have no words of their own.
            case 'app.start' || 'app.debugPort' || 'app.started':
              notify('session.log', {'event': event});
          }
        },
      );
      final started = _session = session;
      unawaited(started.exitCode.then((code) {
        if (identical(_session, started)) {
          _session = null;
          _inspector?.dispose();
          _inspector = null;
          notify('session.exited', {'exitCode': code});
        }
      }));
      Future<T> whileRunning<T>(Future<T> step) => Future.any([
            step,
            cancel.future.then((_) => throw const StartCancelled()),
            started.exitCode.then((_) => throw StateError('the app was closed while it was starting')),
          ]);
      final inspector = await whileRunning(InspectorClient.connect(started.wsUri));
      _inspector = inspector;
      try {
        await whileRunning(inspector.waitForFirstFrameRasterized(
            timeout: firstPictureTimeout,
            onSlow: () => notify('session.log', {'event': 'app.noPicture'})));
      } on TimeoutException catch (e) {
        throw StateError(e.duration == firstPictureTimeout ? noFirstPicture : noAnswerDuringStart);
      }
      await whileRunning(_onConnected(inspector));
      return {..._status(), 'wsUri': started.wsUri.toString()};
    } catch (e) {
      // A newer start may already be under way: only this one is stopped.
      if (identical(_cancelStart, cancel)) {
        await _stopSession();
      } else {
        await session?.stop();
      }
      throw RpcException(RpcError.sessionFailed, 'could not start app: ${e is StateError ? e.message : e}');
    } finally {
      if (identical(_cancelStart, cancel)) _cancelStart = null;
    }
  }

  void _stopStart() {
    final cancel = _cancelStart;
    _cancelStart = null;
    if (cancel != null && !cancel.isCompleted) cancel.complete();
  }

  Future<Map<String, Object?>> _attach(String wsUri) async {
    await _stopSession();
    try {
      _inspector = await InspectorClient.connect(Uri.parse(wsUri),
          timeout: const Duration(seconds: 20));
      final inspector = _inspector!;
      await _onConnected(inspector);
      unawaited(inspector.service.onDone.then((_) {
        if (identical(_inspector, inspector)) {
          _inspector = null;
          notify('session.exited', {'exitCode': -1});
        }
      }));
      return {..._status(), 'wsUri': wsUri};
    } catch (e) {
      throw RpcException(RpcError.sessionFailed, 'could not attach: $e');
    }
  }

  Future<void> _stopSession() async {
    _stopStart();
    _pictureTimer?.cancel();
    unawaited(_picture?.close());
    _picture = null;
    final inspector = _inspector;
    final session = _session;
    _inspector = null;
    _session = null;
    await inspector?.dispose();
    await session?.stop();
  }

  Future<Map<String, Object?>> _hotReload() async {
    final inspector = _requireInspector();
    final watch = Stopwatch()..start();
    String message;
    if (_session case final session?) {
      final r = await session.hotReload();
      final result = r['result'];
      if (result is! Map || result['code'] != 0) {
        throw RpcException(RpcError.sessionFailed, 'hot reload failed: $r');
      }
      message = '${result['message']}';
    } else {
      message = await inspector.hotReloadViaVmService();
    }
    return {'message': message, 'ms': watch.elapsedMilliseconds};
  }

  /// Attached apps belong to another tool (Dart-Code, a terminal), which owns
  /// restarts; only sessions started here can be restarted.
  Future<Map<String, Object?>> _hotRestart() async {
    final session = _session;
    final old = _requireInspector();
    if (session == null) {
      throw RpcException(RpcError.noSession,
          'hot restart is only available for apps started by Widgetloom; restart from your debugger');
    }
    final watch = Stopwatch()..start();
    final r = await session.hotRestart();
    final result = r['result'];
    if (result is! Map || result['code'] != 0) {
      throw RpcException(RpcError.sessionFailed, 'hot restart failed: $r');
    }
    _inspector = null;
    await old.dispose();
    // The VM service socket can close while the restarted isolate comes up
    // ("Service connection disposed"); a fresh connection then works.
    Object? lastError;
    for (var attempt = 1; attempt <= 3; attempt++) {
      InspectorClient? inspector;
      try {
        inspector = await InspectorClient.connect(session.wsUri,
            replacedIsolateId: old.isolateId)
          ..ignoreErrorsUntil = old.lastErrorAt ?? old.ignoreErrorsUntil;
        // A Flutter app draws no frames while another app (or the lock screen)
        // is in front. The restart worked and the inspector answers, so keep
        // the connection and say what to do instead of dropping the app.
        var drew = true;
        try {
          await inspector.waitForFirstFrameRasterized();
        } on TimeoutException {
          drew = false;
          stderr.writeln('[restart] no first frame; isolates: ${await inspector.describeIsolates()}');
        }
        await _onConnected(inspector);
        if (!identical(_session, session)) {
          await inspector.dispose();
          throw RpcException(RpcError.noSession, appStoppedDuringRestart);
        }
        _inspector = inspector;
        if (!drew) throw RpcException(RpcError.sessionFailed, noFrameAfterRestart);
        return {'message': '${result['message']}', 'ms': watch.elapsedMilliseconds};
      } on RpcException {
        rethrow;
      } catch (e) {
        lastError = e;
        stderr.writeln('[restart] reconnect attempt $attempt failed: $e');
        await inspector?.dispose().catchError((_) {});
        if (!identical(_session, session)) {
          throw RpcException(RpcError.noSession, appStoppedDuringRestart);
        }
      }
    }
    // A frozen or closed app often reports its exit just after the last attempt.
    final exited = await session.exitCode
        .then((_) => true)
        .timeout(const Duration(seconds: 5), onTimeout: () => false);
    if (exited) throw RpcException(RpcError.noSession, appStoppedDuringRestart);
    // Still running but silent: Android froze it in the background. The next
    // inspector.tree (Refresh) reconnects once it is in front again.
    stderr.writeln('[restart] app not answering after the restart: $lastError');
    throw RpcException(RpcError.sessionFailed, appNotAnsweringAfterRestart);
  }

  Future<Map<String, Object?>> _tree() async {
    final watch = Stopwatch()..start();
    // After a restart the app didn't answer (frozen in the background), a
    // Refresh with the app in front reconnects.
    final session = _session;
    if (_inspector == null && session != null) {
      try {
        final inspector = await InspectorClient.connect(session.wsUri, timeout: const Duration(seconds: 15));
        await _onConnected(inspector);
        if (identical(_session, session) && _inspector == null) {
          _inspector = inspector;
        } else {
          await inspector.dispose();
        }
      } catch (e) {
        throw RpcException(RpcError.noSession, '$appNotAnsweringAfterRestart ($e)');
      }
    }
    final root = await _requireInspector().summaryTree().timeout(const Duration(seconds: 30),
        onTimeout: () => throw RpcException(RpcError.sessionFailed, 'the app did not answer within 30 s'));
    final roots = <String, String?>{};
    final tree = widgetRecords(root, (file) {
      final pkg = roots.putIfAbsent(file, () => packageRootOf(file));
      return pkg == null ? const {} : _classes.classesIn(pkg);
    });
    return {
      'rootIds': tree.rootIds,
      'records': tree.records,
      'elapsedMs': watch.elapsedMilliseconds,
    };
  }

  /// Wires VM events of a new inspector connection to notifications.
  Future<void> _onConnected(InspectorClient inspector) async {
    // Before the streams start: errors from before this connection are replayed then.
    inspector.errors.listen((e) => notify('app.error', e.toJson()));
    await inspector.listenToVmStreams();
    inspector.reloads.listen((_) => notify('app.reloaded', {}));
    inspector.frames.listen((_) => _onFrame());
    inspector.deviceSelections.listen((e) {
      final uri = e['fileUri'];
      notify('inspector.deviceSelection', {
        if (uri is String) 'file': Uri.parse(uri).toFilePath(),
        'line': e['line'],
        'column': e['column'],
      });
    });
  }

  static List<String> _ids(Object? ids) {
    if (ids is! List || ids.length > 5000 || ids.any((i) => i is! String)) {
      throw RpcException(RpcError.invalidParams, 'runtimeIds must be a list of strings');
    }
    return ids.cast<String>();
  }

  static Map<String, Object?> _stateJson(AppState s) =>
      {'lifecycle': s.lifecycle, 'frames': s.frames, 'platform': s.platform};

  Future<Map<String, Object?>> _rects(Object? value) async {
    final ids = _ids(value);
    final watch = Stopwatch()..start();
    final GlobalLayout layout;
    try {
      layout = await _requireInspector().globalRects(ids);
    } on ArgumentError catch (e) {
      throw RpcException(RpcError.invalidParams, '$e');
    }
    return {
      'rects': layout.rectsJson(),
      'devicePixelRatio': layout.devicePixelRatio,
      'physicalWidth': layout.physicalWidth,
      'physicalHeight': layout.physicalHeight,
      if (layout.app case final app?) 'app': _stateJson(app),
      'elapsedMs': watch.elapsedMilliseconds,
    };
  }

  Timer? _frameTimer;
  DateTime? _framesSince;

  /// Coalesces `Flutter.Frame` events: notifies 250 ms after the last frame,
  /// or every second during continuous animation.
  void _onFrame() {
    final now = DateTime.now();
    final since = _framesSince ??= now;
    _frameTimer?.cancel();
    final overdue = now.difference(since) >= const Duration(seconds: 1);
    _frameTimer = Timer(overdue ? Duration.zero : const Duration(milliseconds: 250), () {
      _framesSince = null;
      notify('app.frame', {});
    });
  }

  /// Bounded: a page that is not being drawn can leave a screenshot without an
  /// answer, and a frozen app never answers.
  Future<Map<String, Object?>> _screenshot(String? runtimeId, double ratio) =>
      _takeScreenshot(runtimeId, ratio).timeout(const Duration(seconds: 10),
          onTimeout: () => throw RpcException(RpcError.sessionFailed, 'the app sent no picture within 10 s'));

  ChromePicture? _picture;
  Timer? _pictureTimer;

  /// How long after the last change Chrome's pictures still come. One sharp
  /// screenshot takes their place then.
  static const pictureTail = Duration(milliseconds: 400);

  Future<Map<String, Object?>> _showLive(Object? raw) async {
    if (raw is! List) throw RpcException(RpcError.invalidParams, 'inspector.live needs "values"');
    final values = [
      for (final v in raw)
        if (v case {'runtimeId': final String id, 'kind': final String kind, 'value': final num value} when LiveValue.kinds.contains(kind) && value.isFinite)
          LiveValue(id, kind, value)
        else
          throw RpcException(RpcError.invalidParams, 'not a live value: $v'),
    ];
    final inspector = _requireInspector();
    final watch = Stopwatch()..start();
    final port = _session?.chromePort;
    if (port != null) {
      final picture = _picture ??= ChromePicture(port, (jpeg, width, height) =>
          notify('app.picture', {'jpegBase64': jpeg, 'logicalWidth': width, 'logicalHeight': height}));
      _pictureTimer?.cancel();
      await picture.start().timeout(const Duration(seconds: 2), onTimeout: () => false);
    }
    try {
      final shown = await inspector.showLive(values);
      return {'shown': shown, 'elapsedMs': watch.elapsedMilliseconds};
    } finally {
      _pictureTimer?.cancel();
      if (_picture case final picture?) {
        _pictureTimer = Timer(pictureTail, () {
          picture.stop();
          notify('app.pictureEnd', {});
        });
      }
    }
  }

  Future<Map<String, Object?>> _takeScreenshot(String? runtimeId, double ratio) async {
    final watch = Stopwatch()..start();
    final inspector = _requireInspector();
    final id = runtimeId ?? (await inspector.summaryTree()).valueId!;
    final size = ((await inspector.layout(id))['size'] as Map?)?.cast<String, Object?>();
    if (size == null) {
      throw RpcException(RpcError.invalidParams, 'widget has no size');
    }
    final w = double.parse('${size['width']}');
    final h = double.parse('${size['height']}');
    final png = await inspector.widgetScreenshot(id,
        width: w * ratio, height: h * ratio, maxPixelRatio: ratio);
    if (png == null) {
      throw RpcException(RpcError.sessionFailed, 'screenshot unavailable');
    }
    return {
      'pngBase64': base64.encode(png),
      'logicalWidth': w,
      'logicalHeight': h,
      'elapsedMs': watch.elapsedMilliseconds,
    };
  }

  Future<void> _dispose() async {
    _frameTimer?.cancel();
    await _stopSession();
    await _engine.dispose();
  }
}
