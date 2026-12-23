import 'dart:io';

import 'package:dart_runtime/dart_runtime.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

/// A stand-in for `flutter run --machine` that prints [lines] and stays a moment.
String fakeFlutter(Directory dir, List<String> lines) {
  if (Platform.isWindows) {
    final file = File(p.join(dir.path, 'flutter.bat'));
    file.writeAsStringSync(['@echo off', for (final l in lines) 'echo $l', 'ping -n 3 127.0.0.1 >nul'].join('\r\n'));
    return file.path;
  }
  final file = File(p.join(dir.path, 'flutter'));
  file.writeAsStringSync(['#!/bin/sh', for (final l in lines) "echo '$l'", 'sleep 2'].join('\n'));
  Process.runSync('chmod', ['+x', file.path]);
  return file.path;
}

void main() {
  test('the events of the start are heard while it goes on, from the first one', () async {
    final dir = Directory.systemTemp.createTempSync('fc_daemon');
    addTearDown(() => dir.deleteSync(recursive: true));
    final heard = <Object?>[];
    final session = await FlutterRunSession.start(
      projectDir: dir.path,
      deviceId: 'fake',
      flutterExecutable: fakeFlutter(dir, [
        '[{"event":"app.start","params":{"appId":"a"}}]',
        '[{"event":"app.progress","params":{"appId":"a","message":"Launching lib/main.dart on Chrome in debug mode..."}}]',
        '[{"event":"app.debugPort","params":{"appId":"a","wsUri":"ws://127.0.0.1:1/x"}}]',
        '[{"event":"app.started","params":{"appId":"a"}}]',
      ]),
      onEvent: (e) => heard.add(e['event']),
    );
    expect(session.appId, 'a');
    expect(heard, ['app.start', 'app.progress', 'app.debugPort', 'app.started']);
    await session.exitCode;
  });
}
