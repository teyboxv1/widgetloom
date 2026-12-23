import 'dart:io';
import 'dart:typed_data';

/// Full-device PNG via `adb exec-out screencap -p` (includes system bars).
Future<Uint8List> adbScreencap(String deviceId) async {
  final r = await Process.run(
    'adb',
    ['-s', deviceId, 'exec-out', 'screencap', '-p'],
    stdoutEncoding: null,
  );
  if (r.exitCode != 0) {
    throw ProcessException('adb', ['screencap'], '${r.stderr}', r.exitCode);
  }
  return Uint8List.fromList(r.stdout as List<int>);
}

/// Width/height from a PNG's IHDR chunk.
(int, int) pngSize(Uint8List png) {
  final d = ByteData.sublistView(png);
  return (d.getUint32(16), d.getUint32(20));
}
