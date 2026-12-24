import 'dart:io';

import 'package:dart_runtime/dart_runtime.dart';
import 'package:dart_runtime/src/process_guard.dart';

/// Widgetloom companion process (JSON-RPC 2.0, one message per line).
///
///   fc_companion [--dart-sdk <path>] [--flutter <flutter executable>]
///
/// stdout carries protocol messages only; diagnostics go to stderr.
Future<void> main(List<String> args) async {
  String? opt(String name) {
    final i = args.indexOf('--$name');
    return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
  }

  final guard = ProcessGuard.install();
  final companion = Companion(
    input: stdin,
    output: stdout,
    dartSdkPath: opt('dart-sdk'),
    flutterExecutable: opt('flutter'),
  );
  await companion.serve();
  await stdout.flush();
  guard?.release();
  exit(0);
}
