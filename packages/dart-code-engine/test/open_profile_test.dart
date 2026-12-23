import 'dart:async';
import 'dart:io';

import 'package:dart_code_engine/dart_code_engine.dart';
import 'package:path/path.dart' as p;
import 'package:test/test.dart';

void main() {
  test('first open builds the analysis context; the next open reuses it', () async {
    final engine = TransformEngine();
    final fixture = p.normalize(p.absolute(p.join(
      'test',
      'fixtures',
      'cases',
      '01_padding_all_const',
      'input.dart',
    )));
    final content = File(fixture).readAsStringSync();
    final offset = content.indexOf('Padding(');
    Future<InspectResult> once() => engine.inspect(InspectRequest(
          file: fixture,
          offset: offset,
          content: content,
          expectedSha256: sha256Of(content),
        ));
    // A timer that never fires means getResolvedUnit did not return to the
    // event loop. A same-isolate prewarm would then stall every companion RPC.
    var maxGapMs = 0;
    var ticks = 0;
    var lastTick = DateTime.now().millisecondsSinceEpoch;
    final stall = Timer.periodic(const Duration(milliseconds: 20), (_) {
      final now = DateTime.now().millisecondsSinceEpoch;
      final gap = now - lastTick;
      if (gap > maxGapMs) maxGapMs = gap;
      lastTick = now;
      ticks += 1;
    });
    final cold = await once();
    stall.cancel();
    final coldProfile = engine.lastOpenProfile!;
    // ignore: avoid_print
    print('COLD elapsed=${cold.elapsedMs} collection=${coldProfile.collectionMs} '
        'resolve=${coldProfile.resolveMs} created=${coldProfile.createdCollection} '
        'maxEventGapMs=$maxGapMs ticks=$ticks');
    final warm = await once();
    final warmProfile = engine.lastOpenProfile!;
    // ignore: avoid_print
    print('WARM elapsed=${warm.elapsedMs} collection=${warmProfile.collectionMs} '
        'resolve=${warmProfile.resolveMs} created=${warmProfile.createdCollection}');
    expect(cold.ok, isTrue);
    expect(coldProfile.createdCollection, isTrue);
    expect(warmProfile.createdCollection, isFalse);
    expect(warm.elapsedMs, lessThan(1500));
    expect(File(fixture).readAsStringSync(), content);
    await engine.dispose();
  }, timeout: const Timeout(Duration(minutes: 2)));
}
