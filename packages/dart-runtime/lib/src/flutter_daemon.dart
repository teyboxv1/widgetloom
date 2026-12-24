import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// Drives `flutter run --machine`: a documented JSON-over-stdio protocol
/// (lines of the form `[{...}]`). Used as the MVP session owner.
/// `flutter run -d chrome` flags that keep the app window rendering while
/// it is covered or in the background.
const chromeKeepRenderingFlags = [
  '--web-browser-flag=--disable-backgrounding-occluded-windows',
  '--web-browser-flag=--disable-renderer-backgrounding',
];

class FlutterRunSession {
  FlutterRunSession._(this._process, this.log);

  final Process _process;
  final void Function(String line) log;

  final _pending = <int, Completer<Map<String, Object?>>>{};
  final _events = StreamController<Map<String, Object?>>.broadcast();
  var _nextId = 1;

  late final String appId;
  late final Uri wsUri;
  late final String deviceId;

  /// Where Chrome's own debugging protocol listens (on this computer only).
  late final int? chromePort;

  static Future<int> _freePort() async {
    final socket = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
    final port = socket.port;
    await socket.close();
    return port;
  }

  /// Raw daemon events (`app.log`, `app.progress`, ...).
  Stream<Map<String, Object?>> get events => _events.stream;

  Future<int> get exitCode => _process.exitCode;

  /// Starts the app and completes once `app.started` has been received (the
  /// VM Service URI arrives earlier, in `app.debugPort`). [onEvent] gets every
  /// event of [events] from the first one on, so also those of the start.
  /// When [cancel] completes first, or the start fails, everything it started
  /// is ended; a cancelled one throws [StartCancelled].
  static Future<FlutterRunSession> start({
    required String projectDir,
    required String deviceId,
    String target = 'lib/main.dart',
    String? flutterExecutable,
    Map<String, String>? environment,
    Duration timeout = const Duration(minutes: 6),
    void Function(String line)? log,
    void Function(Map<String, Object?> event)? onEvent,
    Future<void>? cancel,
  }) async {
    final debugPort = deviceId == 'chrome' ? await _freePort() : null;
    final process = await Process.start(
      flutterExecutable ?? (Platform.isWindows ? 'flutter.bat' : 'flutter'),
      [
        'run', '--machine', '-d', deviceId, '--target', target,
        // Chrome stops painting a window that is fully covered (by VS Code,
        // say), and the first frame then never rasterizes.
        if (deviceId == 'chrome') ...chromeKeepRenderingFlags,
        if (debugPort != null) '--web-browser-debug-port=$debugPort',
      ],
      workingDirectory: projectDir,
      environment: environment,
      runInShell: Platform.isWindows,
    );
    final session = FlutterRunSession._(process, log ?? (_) {});
    session.deviceId = deviceId;
    session.chromePort = debugPort;
    if (onEvent != null) session.events.listen(onEvent);
    session._listen();

    final appPort = session.events
        .firstWhere((e) => e['event'] == 'app.debugPort');
    final started = session.events.firstWhere((e) => e['event'] == 'app.started');
    final exited = process.exitCode.then<Map<String, Object?>>(
        (code) => throw StateError('flutter run exited early with code $code'));

    final ended = [
      exited,
      if (cancel != null) cancel.then<Map<String, Object?>>((_) => throw const StartCancelled()),
    ];
    try {
      final port = await Future.any([appPort, ...ended]).timeout(timeout);
      final params = (port['params'] as Map).cast<String, Object?>();
      session.appId = params['appId'] as String;
      session.wsUri = Uri.parse(params['wsUri'] as String);
      await Future.any([started, ...ended]).timeout(timeout);
      return session;
    } catch (_) {
      await session._killTree();
      rethrow;
    }
  }

  void _listen() {
    _process.stdout
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen((line) {
      log('<- $line');
      final trimmed = line.trim();
      if (!trimmed.startsWith('[{') || !trimmed.endsWith('}]')) return;
      final Object? decoded;
      try {
        decoded = jsonDecode(trimmed);
      } on FormatException {
        return;
      }
      for (final msg in (decoded as List).cast<Map<String, Object?>>()) {
        final id = msg['id'];
        if (id is int && _pending.containsKey(id) && !msg.containsKey('method')) {
          _pending.remove(id)!.complete(msg);
        } else if (msg.containsKey('event') && !_events.isClosed) {
          _events.add(msg);
        }
      }
    });
    _process.stderr
        .transform(utf8.decoder)
        .transform(const LineSplitter())
        .listen((line) => log('!! $line'));
  }

  /// Sends a daemon request and returns the full response message.
  Future<Map<String, Object?>> request(String method,
      [Map<String, Object?> params = const {}]) {
    final id = _nextId++;
    final completer = _pending[id] = Completer<Map<String, Object?>>();
    final line = jsonEncode([
      {'id': id, 'method': method, 'params': params},
    ]);
    log('-> $line');
    _process.stdin.writeln(line);
    return completer.future.timeout(const Duration(minutes: 2));
  }

  /// Hot reload (`fullRestart: false`) via the documented `app.restart`.
  Future<Map<String, Object?>> hotReload({String reason = 'widgetloom'}) =>
      request('app.restart', {
        'appId': appId,
        'fullRestart': false,
        'pause': false,
        'reason': reason,
      });

  /// Hot restart (`fullRestart: true`): the app state is lost and the main
  /// isolate is replaced, so inspector connections must be re-established.
  Future<Map<String, Object?>> hotRestart({String reason = 'widgetloom'}) =>
      request('app.restart', {
        'appId': appId,
        'fullRestart': true,
        'pause': false,
        'reason': reason,
      });

  Future<void>? _stopping;

  /// Stops the app and ends the tools. Every caller waits for the same stop.
  Future<void> stop() => _stopping ??= _stop();

  Future<void> _stop() async {
    try {
      // Tools that have already ended never answer.
      await Future.any<Object?>([request('app.stop', {'appId': appId}), exitCode])
          .timeout(const Duration(seconds: 20));
    } catch (_) {
      // Fall through to kill.
    }
    // The tools end by themselves once the app has stopped.
    final ended = await _process.exitCode.then((_) => true).timeout(const Duration(seconds: 3), onTimeout: () => false);
    if (!ended) await _killTree();
    await _events.close();
  }

  /// Ends `flutter run` with everything it started. On Windows the process
  /// here is only the shell around it, and killing that leaves the rest.
  Future<void> _killTree() async {
    if (Platform.isWindows) {
      await Process.run('taskkill', ['/PID', '${_process.pid}', '/T', '/F']);
    } else {
      _process.kill();
    }
    await _process.exitCode.timeout(const Duration(seconds: 10), onTimeout: () => -1);
  }
}

/// The start was stopped on purpose.
class StartCancelled implements Exception {
  const StartCancelled();
  @override
  String toString() => 'the start was stopped';
}
