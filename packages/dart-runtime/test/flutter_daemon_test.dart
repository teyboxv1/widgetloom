import 'dart:async';
import 'dart:convert';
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

  // What `flutter run` starts must not outlive it. The stand-in's `ping` plays Chrome.
  bool pinging(String address) =>
      Process.runSync('powershell', [
        '-NoProfile', '-Command',
        "@(Get-CimInstance Win32_Process -Filter \"Name='ping.exe'\" | Where-Object CommandLine -match '$address').Count",
      ]).stdout.toString().trim() != '0';

  Future<void> until(bool Function() ok) async {
    for (var i = 0; i < 20 && !ok(); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 250));
    }
    expect(ok(), isTrue);
  }

  String endless(Directory dir, String address) =>
      (File(p.join(dir.path, 'flutter.bat'))..writeAsStringSync('@echo off\r\nping -n 60 $address >nul')).path;

  test('a start that is stopped ends everything it started', () async {
    final dir = Directory.systemTemp.createTempSync('fc_daemon');
    addTearDown(() => dir.deleteSync(recursive: true));
    final cancel = Completer<void>();
    final start = FlutterRunSession.start(
        projectDir: dir.path, deviceId: 'fake', flutterExecutable: endless(dir, '127.0.0.71'), cancel: cancel.future);
    final stopped = expectLater(start, throwsA(isA<StartCancelled>()));
    await until(() => pinging('127.0.0.71'));
    cancel.complete();
    await stopped;
    expect(pinging('127.0.0.71'), isFalse);
  }, testOn: 'windows');

  var compiled = false;
  // Compiled once: the tests below need the real process.
  late final Future<String> exe = () async {
    final dir = Directory.systemTemp.createTempSync('fc_companion');
    compiled = true;
    final path = p.join(dir.path, 'companion.exe');
    final built = await Process.run(Platform.resolvedExecutable, ['compile', 'exe', p.join('bin', 'fc_companion.dart'), '-o', path]);
    expect(built.exitCode, 0, reason: '${built.stdout}${built.stderr}');
    return path;
  }();
  tearDownAll(() async {
    if (compiled) File(await exe).parent.deleteSync(recursive: true);
  });

  for (final how in ['killed', 'closed']) {
    test('a companion that is $how during a start leaves nothing running', () async {
      final address = how == 'killed' ? '127.0.0.72' : '127.0.0.73';
      final dir = Directory.systemTemp.createTempSync('fc_daemon');
      addTearDown(() => dir.deleteSync(recursive: true));
      final companion = await Process.start(await exe, ['--flutter', endless(dir, address)]);
      companion.stdout.drain<void>();
      companion.stderr.drain<void>();
      companion.stdin.writeln(jsonEncode({
        'jsonrpc': '2.0', 'id': 1, 'method': 'session.start',
        'params': {'projectDir': dir.path, 'deviceId': 'fake'},
      }));
      await companion.stdin.flush();
      await until(() => pinging(address));
      how == 'killed' ? companion.kill() : await companion.stdin.close();
      await companion.exitCode.timeout(const Duration(seconds: 10));
      await until(() => !pinging(address));
    }, testOn: 'windows', timeout: const Timeout(Duration(minutes: 2)));
  }
}
