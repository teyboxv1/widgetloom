import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart' show sha256Of;
import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

class _LineSink implements StringSink {
  final lines = StreamController<Map<String, Object?>>.broadcast();
  final _buffer = StringBuffer();

  @override
  void write(Object? obj) {
    _buffer.write(obj);
    var text = _buffer.toString();
    var nl = text.indexOf('\n');
    while (nl >= 0) {
      lines.add((jsonDecode(text.substring(0, nl)) as Map).cast());
      text = text.substring(nl + 1);
      nl = text.indexOf('\n');
    }
    _buffer
      ..clear()
      ..write(text);
  }

  @override
  void writeln([Object? obj = '']) => write('$obj\n');
  @override
  void writeAll(Iterable<Object?> objects, [String separator = '']) =>
      write(objects.join(separator));
  @override
  void writeCharCode(int charCode) => write(String.fromCharCode(charCode));
}

void main() {
  late StreamController<List<int>> input;
  late _LineSink output;
  late Future<void> served;
  var nextId = 1;

  Future<Map<String, Object?>> rpc(String method,
      [Map<String, Object?> params = const {}]) {
    final id = nextId++;
    final reply = output.lines.stream.firstWhere((m) => m['id'] == id);
    input.add(utf8.encode(
        '${jsonEncode({'jsonrpc': '2.0', 'id': id, 'method': method, 'params': params})}\n'));
    return reply.timeout(const Duration(minutes: 2));
  }

  setUpAll(() {
    input = StreamController();
    output = _LineSink();
    served = Companion(input: input.stream, output: output).serve();
  });

  tearDownAll(() async {
    await rpc('shutdown');
    await served.timeout(const Duration(seconds: 30));
  });

  test('initialize reports protocol and supported widgets', () async {
    final r = (await rpc('initialize'))['result'] as Map;
    expect(r['protocolVersion'], companionProtocolVersion);
    expect((r['supportedWidgets'] as Map)['Padding'], contains('setPadding'));
  });

  test('unknown methods and bad params are JSON-RPC errors', () async {
    final unknown = await rpc('nope');
    expect((unknown['error'] as Map)['code'], RpcError.methodNotFound);
    final bad = await rpc('session.attach', {});
    expect((bad['error'] as Map)['code'], RpcError.invalidParams);
    final badOp = await rpc('engine.compute', {'file': 'x.dart'});
    expect((badOp['error'] as Map)['code'], RpcError.invalidParams);
    final missing = (await rpc('engine.inspect', {
      'file': 'no-such-widgetloom.dart',
      'line': 1,
      'column': 1,
    }))['result'] as Map;
    expect(missing['ok'], isFalse);
    expect(missing['status'], 'notFound');
  });

  test('engine.inspect classifies source and does not write', () async {
    final fixture = p.join(Directory.current.path, '..', 'dart-code-engine',
        'test', 'fixtures', 'cases', '01_padding_all_const', 'input.dart');
    final source = File(fixture).readAsStringSync();
    final result = (await rpc('engine.inspect', {
      'file': p.normalize(fixture),
      'offset': source.indexOf('Padding('),
      'content': source,
      'expectedSha256': sha256Of(source),
    }))['result'] as Map;
    expect(result['ok'], isTrue, reason: '$result');
    final padding = ((result['properties'] as List).cast<Map>())
        .firstWhere((p) => p['name'] == 'padding');
    expect(padding['state'], 'literal');
    expect(padding['editableBy'], 'setPadding');
    expect(File(fixture).readAsStringSync(), source);
  });

  test('engine.projectSymbols indexes Brew read-only', () async {
    final brew = p.normalize(p.join(Directory.current.path, '..', '..', 'examples', 'brew_app'));
    final theme = File(p.join(brew, 'lib', 'theme.dart'));
    final before = theme.readAsStringSync();
    final result = (await rpc('engine.projectSymbols', {'packageRoot': brew}))['result'] as Map;
    expect(result['ok'], isTrue, reason: '$result');
    expect(result['packageName'], 'brew_app');
    final names = [for (final c in (result['components'] as List).cast<Map>()) c['name']];
    expect(names, containsAll(['BrewApp', 'HomeScreen', 'DetailScreen', 'DrinkCard']));
    final screens = {for (final s in (result['screens'] as List).cast<Map>()) s['name']: s['reasons']};
    expect(screens['DetailScreen'], ['scaffold', 'route']);
    expect(screens['HomeScreen'], ['tab']);
    final caramel = (result['colors'] as List).cast<Map>().firstWhere((c) => c['name'] == 'BrewColors.caramel');
    expect(caramel['value'], '#FFC67C4E');
    expect(theme.readAsStringSync(), before);
    final missing = (await rpc('engine.projectSymbols', {}))['error'] as Map;
    expect(missing['code'], -32602);
  }, timeout: const Timeout(Duration(minutes: 3)));

  test('inspector calls without an app say so', () async {
    final r = await rpc('inspector.tree');
    expect((r['error'] as Map)['code'], RpcError.noSession);
    final restart = await rpc('session.hotRestart');
    expect((restart['error'] as Map)['code'], RpcError.noSession);
    final s = (await rpc('session.status'))['result'] as Map;
    expect(s['mode'], 'none');
  });

  test('engine.compute keeps the analysis context warm', () async {
    final fixture = p.join(Directory.current.path, '..', 'dart-code-engine',
        'test', 'fixtures', 'cases', '01_padding_all_const', 'input.dart');
    final source = File(fixture).readAsStringSync();
    Future<Map> compute(String content) async =>
        (await rpc('engine.compute', {
          'file': p.normalize(fixture),
          'offset': content.indexOf('Padding('),
          'operation': {
            'type': 'setPadding',
            'value': {'top': 20, 'right': 20, 'bottom': 20, 'left': 20},
          },
          'content': content,
        }))['result'] as Map;

    final cold = await compute(source);
    expect(cold['ok'], isTrue, reason: '$cold');
    final warm = await compute(source.replaceFirst('Padding(', 'Padding( '));
    expect(warm['ok'], isTrue, reason: '$warm');
    printOnFailure('cold ${cold['elapsedMs']} ms, warm ${warm['elapsedMs']} ms');
    expect(warm['elapsedMs'] as int, lessThan(cold['elapsedMs'] as int));
    expect(File(fixture).readAsStringSync(), source, reason: 'never writes');

    final burst = await Future.wait([
      for (var i = 0; i < 4; i++) compute(source.replaceFirst('Submit', 'S$i')),
    ]);
    for (final (i, r) in burst.indexed) {
      expect(r['ok'], isTrue, reason: '$r');
      expect(r['changedLines'], 2); // one line removed, one added
      expect(r['sourceSha256'],
          sha256Of(source.replaceFirst('Submit', 'S$i')));
    }
  });
}
