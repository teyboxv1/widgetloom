/// Hot restart on a real device, through the companion's RPC interface.
/// Runs only with FC_E2E_DEVICE set (an emulator serial), like the extension's device suites.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

class _Lines implements StringSink {
  final lines = StreamController<String>.broadcast();
  @override
  void writeln([Object? o = '']) => lines.add('$o');
  @override
  void write(Object? o) {}
  @override
  void writeAll(Iterable<dynamic> objects, [String separator = '']) {}
  @override
  void writeCharCode(int c) {}
}

void main() {
  final device = Platform.environment['FC_E2E_DEVICE'];
  final app = p.normalize(p.absolute('../../examples/flutter_test_app'));
  late StreamController<List<int>> input;
  late Future<Map> Function(String method, [Map<String, Object?> params]) rpc;

  setUp(() {
    input = StreamController<List<int>>();
    final out = _Lines();
    final pending = <int, Completer<Map>>{};
    out.lines.stream.listen((l) {
      final m = jsonDecode(l) as Map;
      if (m['id'] is int) pending.remove(m['id'])?.complete(m);
    });
    unawaited(Companion(input: input.stream, output: out).serve());
    var id = 0;
    rpc = (method, [params = const {}]) {
      final c = Completer<Map>();
      pending[++id] = c;
      input.add(utf8.encode('${jsonEncode({'jsonrpc': '2.0', 'id': id, 'method': method, 'params': params})}\n'));
      return c.future;
    };
  });

  tearDown(() async {
    await rpc('session.stop');
    await rpc('shutdown');
  });

  test('restart reconnects to the new isolate', () async {
    expect((await rpc('session.start', {'projectDir': app, 'deviceId': device}))['error'], isNull);
    final before = await rpc('inspector.tree');
    final restart = await rpc('session.hotRestart');
    expect(restart['error'], isNull, reason: '$restart');
    final after = await rpc('inspector.tree');
    expect(after['error'], isNull);
    expect(((after['result'] as Map)['records'] as List).length, ((before['result'] as Map)['records'] as List).length);
  }, timeout: const Timeout(Duration(minutes: 8)), skip: device == null ? 'set FC_E2E_DEVICE to an emulator serial' : false);

  test('an app that is not in front: the restart says why', () async {
    expect((await rpc('session.start', {'projectDir': app, 'deviceId': device}))['error'], isNull);
    // Another app in front stops a Flutter app drawing; the home screen does the same, harmlessly.
    await Process.run('adb', ['-s', device!, 'shell', 'input', 'keyevent', 'KEYCODE_HOME']);
    await Future<void>.delayed(const Duration(seconds: 2));
    final restart = await rpc('session.hotRestart');
    final message = (restart['error'] as Map?)?['message'];
    // Android may freeze or close a background debug app before the reconnect
    // ends; either way the user is told the app was not in front, never a raw socket error.
    expect(message, anyOf(noFrameAfterRestart, appNotAnsweringAfterRestart, appStoppedDuringRestart));
    if (message != appStoppedDuringRestart) {
      // Back in front, a Refresh (inspector.tree) works again.
      await Process.run('adb', ['-s', device, 'shell', 'am', 'start', '-n', 'dev.widgetloom.flutter_test_app/.MainActivity']);
      // A frozen app takes a few seconds to thaw; the user would press Refresh again.
      Map tree = {};
      for (var i = 0; i < 5; i++) {
        await Future<void>.delayed(const Duration(seconds: 4));
        tree = await rpc('inspector.tree');
        if (tree['error'] == null) break;
      }
      expect(tree['error'], isNull, reason: 'refresh with the app in front: $tree');
    }
  }, timeout: const Timeout(Duration(minutes: 8)), skip: device == null ? 'set FC_E2E_DEVICE to an emulator serial' : false);
}
