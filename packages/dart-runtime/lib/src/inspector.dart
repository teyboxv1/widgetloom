import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:vm_service/vm_service.dart';
import 'package:vm_service/vm_service_io.dart';

import 'app_errors.dart';
import 'tab_route.dart';

import 'live_values.dart';

/// `creationLocation` as reported by the inspector (1-based line/column).
class CreationLocation {
  CreationLocation(this.fileUri, this.line, this.column, this.name);

  final String fileUri;
  final int line;
  final int column;
  final String? name;

  String get filePath => Uri.parse(fileUri).toFilePath();

  factory CreationLocation.fromJson(Map<String, Object?> json) =>
      CreationLocation(json['file'] as String, json['line'] as int,
          json['column'] as int, json['name'] as String?);

  Map<String, Object?> toJson() =>
      {'file': fileUri, 'line': line, 'column': column, 'name': name};

  @override
  String toString() => '$fileUri:$line:$column';
}

/// One node of the inspector summary tree, normalised to the shape of
/// `WidgetRecord` in docs/04-architecture.md.
class WidgetNode {
  WidgetNode._(this.json, this.parent);

  final Map<String, Object?> json;
  final WidgetNode? parent;
  final children = <WidgetNode>[];

  String? get valueId => json['valueId'] as String?;
  String get type =>
      (json['widgetRuntimeType'] ?? json['description'] ?? '?') as String;
  String get description => (json['description'] ?? '') as String;
  bool get createdByLocalProject => json['createdByLocalProject'] == true;

  CreationLocation? get location {
    final loc = json['creationLocation'];
    return loc is Map ? CreationLocation.fromJson(loc.cast()) : null;
  }

  static WidgetNode parse(Map<String, Object?> json, [WidgetNode? parent]) {
    final node = WidgetNode._(json, parent);
    for (final c in (json['children'] as List? ?? const [])) {
      node.children.add(parse((c as Map).cast(), node));
    }
    return node;
  }

  Iterable<WidgetNode> walk() sync* {
    yield this;
    for (final c in children) {
      yield* c.walk();
    }
  }

  Iterable<WidgetNode> get ancestors sync* {
    for (var p = parent; p != null; p = p.parent) {
      yield p;
    }
  }

  Map<String, Object?> toRecord() => {
        'runtimeId': valueId,
        'widgetType': type,
        'parentRuntimeId': parent?.valueId,
        'children': [for (final c in children) c.valueId],
        if (location case final l?)
          'source': {'file': l.fileUri, 'line': l.line, 'column': l.column},
        'createdByLocalProject': createdByLocalProject,
      };

  /// Indented one-line-per-node dump for findings/logs.
  String dump({int depth = 0, bool localOnly = true}) {
    final b = StringBuffer();
    void visit(WidgetNode n, int d) {
      final show = !localOnly || n.createdByLocalProject;
      if (show) {
        final loc = n.location;
        final where = loc == null
            ? ''
            : '  @ ${loc.fileUri.split('/').last}:${loc.line}:${loc.column}';
        b.writeln('${'  ' * d}${n.type}$where');
      }
      for (final c in n.children) {
        visit(c, show ? d + 1 : d);
      }
    }

    visit(this, depth);
    return b.toString();
  }
}

/// Where one widget is: `[left, top, width, height]` in the coordinate space
/// of the root render object, before ([box]) and after ([visible]) clipping.
///
/// [painted] is false when an ancestor does not paint it at all: a hidden
/// `IndexedStack` child, `Offstage`, a hidden `Visibility` that keeps its
/// state, a route under an opaque one. [visible] is then empty. A widget that
/// is only scrolled out of view is still [painted].
///
/// [fills] is where the widget itself paints a background, a border or a
/// shadow (for a Container with a margin that is less than [box]); null when it
/// paints none. [solid]: it shows something of its own (text, an icon, a
/// picture) or is a control. [text]: the first words it shows.
typedef WidgetRects = ({
  List<double> box,
  List<double> visible,
  bool painted,
  List<double>? fills,
  bool solid,
  String? text,
});

/// How much of a widget's text is sent: enough to tell widgets apart.
const labelLength = 80;

/// [text] on one line without icon glyphs and embedded widgets, cut to
/// [labelLength]; null when nothing is left. [InspectorClient.rectsExpression]
/// does the same inside the app.
String? shortLabel(String text) {
  final line = String.fromCharCodes(text.runes.take(labelLength * 4).where((c) => c != 0xFFFC && !(c >= 0xE000 && c <= 0xF8FF) && c < 0xF0000))
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();
  if (line.isEmpty) return null;
  return line.runes.length > labelLength ? '${String.fromCharCodes(line.runes.take(labelLength))}…' : line;
}

/// Whether the app is drawing. With [frames] false (the window is minimised,
/// another app is in front) Flutter ignores every request for a new frame:
/// taps and rebuilds neither lay out nor paint until it is back.
///
/// [platform] is `web`, or `defaultTargetPlatform` (`android`, `windows`).
typedef AppState = ({String lifecycle, bool frames, String platform});

const _appStateSource =
    "{'lifecycle': WidgetsBinding.instance.lifecycleState?.name ?? 'unknown', "
    "'frames': WidgetsBinding.instance.framesEnabled, 'platform': kIsWeb ? 'web' : defaultTargetPlatform.name}";

AppState? _appState(Object? json) => json is Map && json['frames'] is bool
    ? (lifecycle: '${json['lifecycle']}', frames: json['frames'] as bool, platform: '${json['platform']}')
    : null;

/// What the running layout says about one widget filling the space it gets.
///
/// [width] and [height]: its parent gives it a limit there. [flexAxis]
/// (`width` / `height`) is the main axis of the Row, Column or Flex it is
/// directly in, and [flexBounded] whether that one has a limit itself.
typedef FillFacts = ({bool width, bool height, String? flexAxis, bool flexBounded});

/// Result of [InspectorClient.globalRects].
class GlobalLayout {
  GlobalLayout(this.rects, this.devicePixelRatio, this.physicalWidth, this.physicalHeight, [this.app]);

  final AppState? app;

  final Map<String, WidgetRects> rects;
  final double devicePixelRatio;
  final double physicalWidth;
  final double physicalHeight;

  /// [rects] as `inspector.rects` answers them. Sent on every frame, so what
  /// is usual is short or left out.
  Map<String, Object?> rectsJson() => {
        for (final MapEntry(key: id, value: r) in rects.entries)
          id: {
            'box': r.box,
            'visible': r.visible,
            if (!r.painted) 'painted': false,
            if (r.fills case final fills?) 'fills': identical(fills, r.box) ? true : fills,
            if (r.solid) 'solid': true,
            if (r.text case final text?) 'text': text,
          },
      };

  factory GlobalLayout.fromJson(List<String> ids, Map<String, Object?> json) {
    final list = json['rects'] as List;
    final rects = <String, WidgetRects>{};
    for (var i = 0; i < ids.length; i++) {
      final r = list[i];
      if (r is! List) continue;
      final v = [for (final n in r.take(8)) (n as num).toDouble()];
      final painted = r[8] as bool;
      final hidden = !painted || v[6] <= 0 || v[7] <= 0;
      final box = v.sublist(0, 4);
      rects[ids[i]] = (
        box: box,
        visible: hidden ? [v[4], v[5], 0.0, 0.0] : v.sublist(4, 8),
        painted: painted,
        fills: switch (r.length > 9 ? r[9] : null) {
          true => box,
          final List<Object?> at => [for (final n in at) (n as num).toDouble()],
          _ => null,
        },
        solid: r.length > 10 && r[10] == true,
        text: r.length > 11 ? r[11] as String? : null,
      );
    }
    return GlobalLayout(rects, (json['dpr'] as num).toDouble(),
        (json['physicalWidth'] as num).toDouble(), (json['physicalHeight'] as num).toDouble(),
        _appState(json['app']));
  }
}

/// Thin client over the documented `ext.flutter.inspector.*` service
/// extensions, reached through `package:vm_service`.
class InspectorClient {
  InspectorClient._(this.service, this.isolateId);

  final VmService service;
  final String isolateId;
  var _group = 0;
  String? _currentGroup;

  static const rootTreeExtension = 'ext.flutter.inspector.getRootWidgetTree';

  /// Connects to the isolate that serves the inspector extensions. After a
  /// hot restart the replaced isolate may linger for a moment: pass its id as
  /// [replacedIsolateId] and it is skipped for the first few seconds.
  static Future<InspectorClient> connect(Uri wsUri,
      {Duration timeout = const Duration(seconds: 60),
      String? replacedIsolateId}) async {
    // Every call has its own timeout: a frozen app (Android freezes debug
    // apps in the background) would otherwise hang a call forever.
    const callTimeout = Duration(seconds: 10);
    final service = await vmServiceConnectUri(wsUri.toString()).timeout(callTimeout);
    final started = DateTime.now();
    final deadline = started.add(timeout);
    while (DateTime.now().isBefore(deadline)) {
      final vm = await service.getVM().timeout(callTimeout);
      final skipReplaced =
          DateTime.now().difference(started) < const Duration(seconds: 5);
      for (final ref in vm.isolates ?? const <IsolateRef>[]) {
        if (skipReplaced && ref.id == replacedIsolateId) continue;
        final Isolate isolate;
        try {
          isolate = await service.getIsolate(ref.id!).timeout(callTimeout);
        } on SentinelException {
          continue; // Exited between getVM and getIsolate (hot restart).
        }
        if (isolate.extensionRPCs?.contains(rootTreeExtension) ?? false) {
          final client = InspectorClient._(service, ref.id!);
          if (await client._treeReady().timeout(callTimeout, onTimeout: () => false)) return client;
        }
      }
      await Future<void>.delayed(const Duration(milliseconds: 300));
    }
    throw TimeoutException('inspector extensions not available', timeout);
  }

  Future<bool> _treeReady() async {
    try {
      final r = await call('ext.flutter.inspector.isWidgetTreeReady');
      return r == true || r == 'true';
    } catch (_) {
      return false;
    }
  }

  /// The widget tree is "ready" before the first frame reaches the screen;
  /// device screenshots must wait for rasterization. A minimised window draws
  /// none until it is restored: [onSlow] is called once when it takes longer
  /// than [slowAfter]. (An app that starts minimised doesn't know it is.)
  Future<void> waitForFirstFrameRasterized(
      {Duration timeout = const Duration(seconds: 30),
      Duration slowAfter = const Duration(seconds: 5),
      void Function()? onSlow}) async {
    final started = DateTime.now();
    final deadline = started.add(timeout);
    var silent = 0;
    while (DateTime.now().isBefore(deadline)) {
      // A busy app may miss one answer. A closed one gives none, and the
      // connection can stay open for minutes.
      const answer = Duration(seconds: 10);
      final r = await call('ext.flutter.didSendFirstFrameRasterizedEvent').timeout(answer, onTimeout: () {
        if (++silent > 1) throw TimeoutException('the app does not answer', answer);
        return null;
      });
      if (r != null) silent = 0;
      if (r is Map && r['enabled'] == 'true') return;
      if (onSlow != null && DateTime.now().difference(started) > slowAfter) {
        onSlow();
        onSlow = null;
      }
      await Future<void>.delayed(const Duration(milliseconds: 200));
    }
    throw TimeoutException('first frame was not rasterized', timeout);
  }

  /// One line per isolate: id, name, pause state, extension count, first-frame flag. For error reports.
  Future<String> describeIsolates() => _describeIsolates()
      .timeout(const Duration(seconds: 5), onTimeout: () => 'no answer from the VM within 5 s');

  Future<String> _describeIsolates() async {
    final rows = <String>[];
    final vm = await service.getVM();
    for (final ref in vm.isolates ?? const <IsolateRef>[]) {
      try {
        final iso = await service.getIsolate(ref.id!);
        Object? ff;
        try {
          ff = (await service.callServiceExtension('ext.flutter.didSendFirstFrameRasterizedEvent', isolateId: ref.id)).json?['enabled'];
        } catch (e) {
          ff = e.runtimeType;
        }
        rows.add('${ref.id}${ref.id == isolateId ? ' (ours)' : ''} ${ref.name} pause=${iso.pauseEvent?.kind} ext=${iso.extensionRPCs?.length} firstFrame=$ff');
      } on SentinelException {
        rows.add('${ref.id} gone');
      }
    }
    return rows.join('; ');
  }

  Future<List<String>> extensions() async {
    final isolate = await service.getIsolate(isolateId);
    return [...?isolate.extensionRPCs]..sort();
  }

  /// Calls a service extension and returns its `result` payload.
  Future<Object?> call(String method, [Map<String, String> args = const {}]) async {
    final response = await service.callServiceExtension(method,
        isolateId: isolateId, args: args);
    final json = response.json ?? const {};
    return json.containsKey('result') ? json['result'] : json;
  }

  Future<String> _newGroup() async {
    if (_currentGroup case final old?) {
      await call('ext.flutter.inspector.disposeGroup', {'objectGroup': old});
    }
    return _currentGroup = 'widgetloom-${_group++}';
  }

  /// The summary tree (the "widgets you wrote" view) with creation
  /// locations. Starts a new object group, invalidating older valueIds.
  Future<WidgetNode> summaryTree() async {
    final group = await _newGroup();
    final result = await call(rootTreeExtension, {
      'groupName': group,
      'isSummaryTree': 'true',
      'withPreviews': 'true',
      'fullDetails': 'true',
    });
    if (result is! Map) {
      throw StateError('unexpected getRootWidgetTree result: $result');
    }
    return WidgetNode.parse(result.cast());
  }

  Future<bool> isWidgetCreationTracked() async {
    final r = await call('ext.flutter.inspector.isWidgetCreationTracked');
    return r == true || r == 'true';
  }

  /// Size and parent-relative offset for a node (DevTools' layout explorer).
  Future<Map<String, Object?>> layout(String valueId) async {
    final r = await call('ext.flutter.inspector.getLayoutExplorerNode', {
      'id': valueId,
      'groupName': _currentGroup!,
      'subtreeDepth': '1',
    });
    return (r as Map).cast();
  }

  String? _inspectorLibraryId;

  static final _idPattern = RegExp(r'^[\w-]+$');

  /// Global rectangles (logical pixels, origin top-left of the app's view)
  /// for inspector valueIds of the current object group.
  ///
  /// No inspector extension reports screen positions (only sizes and
  /// parent offsets), so this evaluates one expression in the app's
  /// `widget_inspector.dart` library that asks each element's render box for
  /// its transform to the root, and intersects the ancestors' paint clips
  /// (scroll viewports, ClipRect, …) to get the visible part. It also reports
  /// whether every ancestor paints the widget (see [rectsExpression]).
  Future<GlobalLayout> globalRects(List<String> ids) async {
    for (final id in ids) {
      if (!_idPattern.hasMatch(id)) throw ArgumentError.value(id, 'id');
    }
    final json = await _evaluateJson(rectsExpression(ids), 'layout').timeout(const Duration(seconds: 20));
    return GlobalLayout.fromJson(ids, (json as Map).cast());
  }

  /// Evaluates [source] (an expression that makes a JSON string) in
  /// `widget_inspector.dart`.
  Future<Object?> _evaluateJson(String source, String what) async {
    final library = _inspectorLibraryId ??= await _libraryId(
        'package:flutter/src/widgets/widget_inspector.dart');
    final ref = await service.evaluate(
        isolateId, library, source.replaceAll('\n', ' '),
        disableBreakpoints: true);
    if (ref is ErrorRef) throw StateError('$what evaluation failed: ${ref.message}');
    if (ref is! InstanceRef || ref.kind != InstanceKind.kString) {
      throw StateError('$what evaluation returned ${ref.json}');
    }
    var text = ref.valueAsString!;
    if (ref.valueAsStringIsTruncated == true) {
      final full = await service.getObject(isolateId, ref.id!,
          offset: 0, count: ref.length) as Instance;
      text = full.valueAsString!;
    }
    return jsonDecode(text);
  }

  Future<void>? _liveReady;

  /// Shows exactly [values] in the app without changing its code, and puts
  /// back what is no longer listed. Returns how many could be shown.
  Future<int> showLive(List<LiveValue> values) async {
    await (_liveReady ??= _installLive().onError((Object e, _) {
      _liveReady = null;
      throw e;
    }));
    final r = await service
        .callServiceExtension(liveExtension, isolateId: isolateId, args: {'values': jsonEncode(values)})
        .timeout(const Duration(seconds: 5));
    if (r.json?['error'] != null) throw StateError('live values failed: ${r.json!['error']}');
    return r.json?['shown'] as int? ?? 0;
  }

  /// The app keeps it across hot reloads and connections, until a restart.
  Future<void> _installLive() async {
    if ((await extensions()).contains(liveExtension)) return;
    final library = _inspectorLibraryId ??= await _libraryId('package:flutter/src/widgets/widget_inspector.dart');
    final ref = await service
        .evaluate(isolateId, library, liveSource.replaceAll('\n', ' '), disableBreakpoints: true)
        .timeout(const Duration(seconds: 10));
    if (ref is! InstanceRef) throw StateError('live values are not available: ${ref is ErrorRef ? ref.message : ref.json}');
  }

  /// Whether the app is drawing right now.
  Future<AppState> appState() async {
    final state = _appState(await _evaluateJson('jsonEncode($_appStateSource)', 'app state').timeout(const Duration(seconds: 5)));
    return state ?? (throw StateError('the app did not say whether it is drawing'));
  }

  /// What the running layout allows for each of [ids]; null where it can't be
  /// told (gone, never laid out, or its layout failed).
  Future<List<FillFacts?>> fillFacts(List<String> ids) async {
    for (final id in ids) {
      if (!_idPattern.hasMatch(id)) throw ArgumentError.value(id, 'id');
    }
    final list = await _evaluateJson(fillExpression(ids), 'fill').timeout(const Duration(seconds: 10)) as List;
    return [
      for (final f in list)
        f is List
            ? (width: f[0] as bool, height: f[1] as bool, flexAxis: f[2] as String?, flexBounded: f[3] as bool)
            : null,
    ];
  }

  /// The expression [fillFacts] evaluates. Public for tests. Like
  /// [rectsExpression] it can't contain `//` comments.
  static String fillExpression(List<String> ids) => '''
(() {
  final out = <Object?>[];
  for (final id in <String>[${ids.map((i) => "'$i'").join(',')}]) {
    Object? facts;
    try {
      final o = WidgetInspectorService.instance.toObject(id);
      final RenderObject? ro = o is Element && o.mounted ? o.renderObject : null;
      if (ro is RenderBox && ro.attached && !ro.debugNeedsLayout) {
        final c = ro.constraints;
        final p = ro.parent;
        String? axis;
        var room = false;
        if (p is RenderFlex) {
          final across = p.direction == Axis.horizontal;
          axis = across ? 'width' : 'height';
          room = across ? p.constraints.hasBoundedWidth : p.constraints.hasBoundedHeight;
        }
        facts = [c.hasBoundedWidth, c.hasBoundedHeight, axis, room];
      }
    } catch (_) {}
    out.add(facts);
  }
  return jsonEncode(out);
})()''';

  /// By how many pixels the contents of each of [ids] overflow right now, as
  /// Flutter's own report writes the number; null where nothing does.
  Future<List<String?>> overflows(List<String> ids) async {
    for (final id in ids) {
      if (!_idPattern.hasMatch(id)) throw ArgumentError.value(id, 'id');
    }
    return (await _evaluateJson(overflowExpression(ids), 'overflow').timeout(const Duration(seconds: 10)) as List).cast<String?>();
  }

  /// The expression [overflows] evaluates. Public for tests. Like
  /// [rectsExpression] it can't contain `//` comments.
  ///
  /// Flutter says that something overflows only in the object's short
  /// description. The amount is what it reports: for a Row or Column, what its
  /// children take along it beyond its own size. The largest one counts.
  static String overflowExpression(List<String> ids) => '''
(() {
  final out = <String?>[];
  for (final id in <String>[${ids.map((i) => "'$i'").join(',')}]) {
    var most = 0.0;
    void look(RenderObject r) {
      if (r is RenderBox && r.attached && r.hasSize && r.toStringShort().endsWith(' OVERFLOWING')) {
        if (r is RenderFlex) {
          final across = r.direction == Axis.horizontal;
          var used = 0.0;
          var count = 0;
          r.visitChildren((c) {
            final s = (c as RenderBox).size;
            used += across ? s.width : s.height;
            count++;
          });
          final over = used + (count > 1 ? r.spacing * (count - 1) : 0.0) - (across ? r.size.width : r.size.height);
          if (over > most) most = over;
        } else {
          r.visitChildren((c) {
            if (c is! RenderBox) return;
            final at = MatrixUtils.transformRect(c.getTransformTo(r), Offset.zero & c.size);
            for (final over in [-at.left, -at.top, at.right - r.size.width, at.bottom - r.size.height]) {
              if (over > most) most = over;
            }
          });
        }
      }
      r.visitChildren(look);
    }
    try {
      final o = WidgetInspectorService.instance.toObject(id);
      final RenderObject? ro = o is Element && o.mounted ? o.renderObject : null;
      if (ro != null) look(ro);
    } catch (_) {}
    out.add(most <= 0 ? null : most > 10 ? most.toStringAsFixed(0) : most > 1 ? most.toStringAsFixed(1) : most.toStringAsPrecision(3));
  }
  return jsonEncode(out);
})()''';

  /// Taps the app at ([x], [y]) logical pixels by sending a pointer down and
  /// up through `GestureBinding`, inside the app. Works on every platform,
  /// including web, where there is no `adb input tap`.
  Future<void> tap(double x, double y) async {
    if (!x.isFinite || !y.isFinite) throw ArgumentError('tap position must be finite');
    final library = _bindingLibraryId ??= await _libraryId('package:flutter/src/widgets/binding.dart');
    final ref = await service.evaluate(
      isolateId,
      library,
      '(() { final b = GestureBinding.instance; final p = Offset($x, $y); '
      'b.handlePointerEvent(PointerDownEvent(pointer: 9001, position: p)); '
      'b.handlePointerEvent(PointerUpEvent(pointer: 9001, position: p)); return "ok"; })()',
      disableBreakpoints: true,
    ).timeout(const Duration(seconds: 10));
    if (ref is ErrorRef) throw StateError('tap failed: ${ref.message}');
  }

  /// Where to tap to show the tab screen [className], or why that can't be told.
  Future<TabRoute> tabRoute({String? runtimeId, required String className, required Iterable<String> own}) async =>
      parseTabRoute(await _evaluateJson(
              tabRouteExpression(runtimeId: runtimeId, className: className, own: own), 'tab route')
          .timeout(const Duration(seconds: 10)));

  String? _bindingLibraryId;

  Future<String> _libraryId(String uri) async {
    final isolate = await service.getIsolate(isolateId);
    for (final lib in isolate.libraries ?? const <LibraryRef>[]) {
      if (lib.uri == uri) return lib.id!;
    }
    throw StateError('$uri is not loaded in the app');
  }

  /// The expression [globalRects] evaluates. Its lines are joined before it is
  /// sent, so it can't contain `//` comments. Public for tests.
  ///
  /// `offstage` asks each ancestor element which children it shows, with the
  /// framework's own `debugVisitOnstageChildren`: `IndexedStack`, `Offstage`,
  /// `SliverOffstage` and `Overlay` (routes under an opaque one) override it.
  /// `RenderObject.paintsChild` does not work here: neither `IndexedStack` nor
  /// `Overlay` overrides it. Two exceptions:
  ///  * viewports and slivers also leave out children that are scrolled away;
  ///    those are painted as soon as they scroll back, so they are not asked
  ///    (the paint clip already makes their visible part empty);
  ///  * `Visibility(maintainSize: true)` does not override it, so its public
  ///    fields are read. By name, because `widget_inspector.dart` does not
  ///    import the class.
  ///
  /// `Opacity(opacity: 0)` counts as painted: it is on the current screen,
  /// keeps its place and still takes taps.
  ///
  /// Answers are shared between widgets, so each ancestor is asked once.
  ///
  /// `own` says what one widget paints and shows by itself: it reads the
  /// render objects its build made, down to the next widget in [ids], so what
  /// a child paints is never counted for its parent and every element is
  /// visited once. Read from what is on screen, not guessed from the widget's
  /// name: a Container without a decoration paints nothing. By name are only
  /// `Ink`, whose decoration is painted by the Material around it, and the
  /// labels of icons, because `widget_inspector.dart` does not import them.
  /// What someone typed into a text field is not read.
  static String rectsExpression(List<String> ids) => '''
(() {
  final out = <Object?>[];
  final known = <Element, bool>{};
$showsFunction
  bool offstage(Element element) {
    final cached = known[element];
    if (cached != null) return cached;
    final path = <Element>[element];
    var result = false;
    element.visitAncestorElements((parent) {
      if (!shows(parent, path.last)) { result = true; return false; }
      final above = known[parent];
      if (above != null) { result = above; return false; }
      path.add(parent);
      return true;
    });
    for (final e in path) { known[e] = result; }
    return result;
  }
  final objects = <Object?>[for (final id in <String>[${ids.map((i) => "'$i'").join(',')}]) WidgetInspectorService.instance.toObject(id)];
  final listed = <Object?>{...objects};
  bool seen(Color? c) => c != null && c.alpha > 0;
  bool line(BorderSide s) => s.style != BorderStyle.none && s.width > 0 && seen(s.color);
  bool decorated(Object? d) {
    if (d == null) return false;
    if (d is BoxDecoration) {
      final b = d.border;
      return seen(d.color) || d.gradient != null || d.image != null || (d.boxShadow ?? const []).isNotEmpty ||
          (b is Border ? line(b.top) || line(b.right) || line(b.bottom) || line(b.left) : b != null && (line(b.top) || line(b.bottom)));
    }
    if (d is ShapeDecoration) {
      final s = d.shape;
      return seen(d.color) || d.gradient != null || d.image != null || (d.shadows ?? const []).isNotEmpty || (s is OutlinedBorder && line(s.side));
    }
    return true;
  }
  String? label(String text) {
    final kept = String.fromCharCodes(text.runes.take(${labelLength * 4}).where((c) => c != 0xFFFC && !(c >= 0xE000 && c <= 0xF8FF) && c < 0xF0000));
    final flat = kept.split(RegExp('[ \\t\\r\\n]+')).where((w) => w.isNotEmpty).join(' ');
    if (flat.isEmpty) return null;
    return flat.runes.length > $labelLength ? String.fromCharCodes(flat.runes.take($labelLength)) + '\\u2026' : flat;
  }
  String nameOf(Element e) => e.widget.runtimeType.toString().split('<').first;
  List<Object?> own(Element element, Rect box, bool hidden) {
    Rect? fills;
    var solid = false;
    var around = false;
    String? text;
    String? hint;
    final name = nameOf(element);
    void fill(RenderObject? r) {
      if (hidden || r is! RenderBox || !r.attached || !r.hasSize || r.size.isEmpty) return;
      final at = MatrixUtils.transformRect(r.getTransformTo(null), Offset.zero & r.size);
      fills = fills?.expandToInclude(at) ?? at;
    }
    void look(Element e) {
      final Widget w = e.widget;
      if (e is RenderObjectElement) {
        final r = e.renderObject;
        if (r is RenderDecoratedBox) {
          if (decorated(r.decoration)) fill(r);
        } else if (w is ColoredBox) {
          if (seen(w.color)) fill(r);
        } else if (r is RenderPhysicalModel) {
          if (seen(r.color) || r.elevation > 0) fill(r);
        } else if (r is RenderPhysicalShape) {
          if (seen(r.color) || r.elevation > 0) fill(r);
        } else if (r is RenderParagraph) {
          solid = true;
          text ??= label(r.text.toPlainText(includeSemanticsLabels: false, includePlaceholders: false));
        } else if (r is RenderCustomPaint) {
          if (r.child == null && (r.painter != null || r.foregroundPainter != null)) solid = true;
        } else if (w is Semantics) {
          final p = w.properties;
          if (p.button == true || p.link == true || p.slider == true || p.textField == true || p.enabled != null || p.selected != null || p.checked != null || p.toggled != null) solid = true;
        } else if (w is LeafRenderObjectWidget) {
          solid = true;
        }
      } else {
        final part = nameOf(e);
        final dynamic d = w;
        try {
          if (part == 'Ink' && decorated(d.decoration)) fill(e.renderObject);
          if (part == 'Icon' && name == 'Icon') hint ??= d.semanticLabel as String?;
          if (part == 'Tooltip' && (name == 'IconButton' || name == 'FloatingActionButton')) hint ??= d.message as String?;
        } catch (_) {}
      }
      e.visitChildren((c) {
        if (listed.contains(c)) { around = true; } else { look(c); }
      });
    }
    try { look(element); } catch (_) {}
    final f = fills;
    final same = f != null && (f.left - box.left).abs() < 0.5 && (f.top - box.top).abs() < 0.5 && (f.right - box.right).abs() < 0.5 && (f.bottom - box.bottom).abs() < 0.5;
    if (around && name != 'Text' && name != 'RichText') text = null;
    final h = hint;
    return [f == null ? null : (same ? true : [f.left, f.top, f.width, f.height]), solid, text ?? (h == null ? null : label(h))];
  }
  for (final o in objects) {
    if (o is Element && !o.mounted) { out.add(null); continue; }
    final RenderObject? ro = o is Element ? o.renderObject : (o is RenderObject ? o : null);
    if (ro is! RenderBox || !ro.attached || !ro.hasSize) { out.add(null); continue; }
    final box = MatrixUtils.transformRect(ro.getTransformTo(null), Offset.zero & ro.size);
    var visible = box;
    RenderObject child = ro;
    for (var p = ro.parent; p != null; child = p, p = p.parent) {
      final clip = p.describeApproximatePaintClip(child);
      if (clip != null) visible = visible.intersect(MatrixUtils.transformRect(p.getTransformTo(null), clip));
    }
    final hidden = o is Element && offstage(o);
    out.add([box.left, box.top, box.width, box.height, visible.left, visible.top, visible.width, visible.height, !hidden, if (o is Element) ...own(o, box, hidden)]);
  }
  final v = WidgetsBinding.instance.platformDispatcher.views.first;
  return jsonEncode({'rects': out, 'dpr': v.devicePixelRatio, 'physicalWidth': v.physicalSize.width, 'physicalHeight': v.physicalSize.height, 'app': $_appStateSource});
})()''';

  /// PNG of a single widget, rendered by the framework (no system bars).
  Future<Uint8List?> widgetScreenshot(String valueId,
      {required double width,
      required double height,
      double maxPixelRatio = 1}) async {
    final r = await call('ext.flutter.inspector.screenshot', {
      'id': valueId,
      'width': '$width',
      'height': '$height',
      'maxPixelRatio': '$maxPixelRatio',
    });
    return r is String ? base64.decode(r) : null;
  }

  /// Framework bookkeeping that the inspector lists next to real properties.
  static const _internalProperties = {'dependencies', 'renderObject', 'state'};

  /// Properties of one node (`getDetailsSubtree`, depth 1), flattened to
  /// name/description pairs.
  Future<List<Map<String, Object?>>> properties(String valueId) async {
    final r = await call('ext.flutter.inspector.getDetailsSubtree', {
      'arg': valueId,
      'objectGroup': _currentGroup!,
      'subtreeDepth': '1',
    });
    final props = r is Map ? (r['properties'] as List? ?? const []) : const [];
    return [
      for (final p in props.cast<Map>())
        if (p['name'] != null &&
            p['level'] != 'hidden' &&
            !_internalProperties.contains(p['name']))
          {
            'name': p['name'],
            'value': p['description'] ?? '',
            if (p['defaultLevel'] == 'fine' || p['level'] == 'fine') 'isDefault': true,
          },
    ];
  }

  /// What a `Text` is painted with, whether it is written on it or comes from
  /// the theme or a DefaultTextStyle. Null for any other widget.
  Future<Map<String, Object?>?> textStyle(String valueId) async {
    if (!_idPattern.hasMatch(valueId)) return null;
    try {
      final style = await _evaluateJson(textStyleExpression(valueId), 'text style').timeout(const Duration(seconds: 5));
      return style is Map ? style.cast<String, Object?>() : null;
    } catch (_) {
      return null;
    }
  }

  /// Public for tests. No `//` comments: its lines are joined.
  static String textStyleExpression(String id) => '''
(() {
  final o = WidgetInspectorService.instance.toObject('$id');
  if (o is! Element || o.widget.runtimeType.toString() != 'Text') return 'null';
  RenderParagraph? found;
  void find(RenderObject r) {
    if (found != null) return;
    if (r is RenderParagraph) {
      found = r;
    } else {
      r.visitChildren(find);
    }
  }
  final root = o.renderObject;
  if (root != null) find(root);
  final p = found;
  if (p == null) return 'null';
  final s = p.text.style;
  return jsonEncode({
    'fontSize': s?.fontSize ?? 14.0,
    'fontWeight': (s?.fontWeight ?? FontWeight.w400).toString(),
    if (s?.height != null) 'height': s!.height,
    if (s?.color != null) 'color': s!.color.toString(),
    'textAlign': p.textAlign.toString().split('.').last,
    'overflow': p.overflow.toString().split('.').last,
    if (p.maxLines != null) 'maxLines': p.maxLines,
  });
})()''';

  /// Effective text direction of [valueId]: the nearest `Directionality`
  /// ancestor in the running tree. `unavailable` when the element is gone or
  /// no Directionality encloses it. Does not read the OS or app locale.
  Future<String> textDirection(String valueId) async {
    if (!_idPattern.hasMatch(valueId)) return 'unavailable';
    try {
      final library = _inspectorLibraryId ??= await _libraryId(
          'package:flutter/src/widgets/widget_inspector.dart');
      final ref = await service.evaluate(
          isolateId, library, _directionExpression(valueId).replaceAll('\n', ' '),
          disableBreakpoints: true);
      if (ref is! InstanceRef || ref.kind != InstanceKind.kString) return 'unavailable';
      final text = ref.valueAsString;
      if (text == 'ltr') return 'ltr';
      if (text == 'rtl') return 'rtl';
      return 'unavailable';
    } catch (_) {
      return 'unavailable';
    }
  }

  /// Walks ancestors so a nested Directionality wins, without registering
  /// an inherited-widget dependency the way `Directionality.of` would.
  static String _directionExpression(String id) => '''
(() {
  final o = WidgetInspectorService.instance.toObject('$id');
  if (o is! Element || !o.mounted) return 'unavailable';
  String? found;
  o.visitAncestorElements((ancestor) {
    final widget = ancestor.widget;
    if (widget is Directionality) {
      found = widget.textDirection.toString() == 'TextDirection.rtl' ? 'rtl' : 'ltr';
      return false;
    }
    return true;
  });
  return found ?? 'unavailable';
})()''';

  /// On-device select mode (`ext.flutter.inspector.show`): taps select a
  /// widget instead of reaching the app, and each tap posts a `navigate`
  /// ToolEvent with the nearest project-file creation location.
  Future<bool> setSelectMode(bool enabled) async {
    final r = await call('ext.flutter.inspector.show', {'enabled': '$enabled'});
    return r is Map && r['enabled'] == 'true';
  }

  final _registeredServices = <String, String>{};
  final _toolEvents = StreamController<Map<String, Object?>>.broadcast();
  final _reloads = StreamController<void>.broadcast();
  final _frames = StreamController<void>.broadcast();
  final _errors = StreamController<AppError>.broadcast();
  Timer? _errorFlush;
  var _streamsListening = false;

  /// `Flutter.Frame` events (posted by the framework in debug and profile).
  Stream<void> get frames => _frames.stream;

  /// Flutter exceptions the app reports. Only listens: whether they come as
  /// `Flutter.Error` events or as printed text is up to the app and to the
  /// tool that started it. Errors from before this connection may be replayed.
  Stream<AppError> get errors => _errors.stream;

  /// When the last error came, by the app's own clock.
  int? lastErrorAt;

  /// Errors up to then are not reported: a new connection gets old output again.
  int? ignoreErrorsUntil;

  bool _isNew(Event e) {
    final at = e.timestamp, until = ignoreErrorsUntil;
    if (at != null && until != null && at <= until) return false;
    if (at != null) lastErrorAt = at;
    return !_errors.isClosed;
  }

  void _onOutput(AppErrorText parser, Event e) {
    final bytes = e.bytes;
    if (bytes == null || !_isNew(e)) return;
    parser.add(utf8.decode(base64.decode(bytes), allowMalformed: true)).forEach(_errors.add);
    if (!parser.pending) return;
    // A report whose last line never comes still counts.
    _errorFlush?.cancel();
    _errorFlush = Timer(const Duration(milliseconds: 400), () {
      if (!_errors.isClosed) parser.flush().forEach(_errors.add);
    });
  }

  /// `navigate` events from on-device selection: fileUri, line, column.
  Stream<Map<String, Object?>> get deviceSelections => _toolEvents.stream;

  /// Fires after every hot reload of the app, whoever triggered it.
  Stream<void> get reloads => _reloads.stream;

  /// Subscribes to the VM streams Widgetloom reacts to. Registered
  /// services (e.g. the Flutter tool's `reloadSources`) are replayed on
  /// subscription to the Service stream.
  Future<void> listenToVmStreams() async {
    if (_streamsListening) return;
    _streamsListening = true;
    service.onServiceEvent.listen((e) {
      if (e.kind == EventKind.kServiceRegistered && e.service != null) {
        _registeredServices[e.service!] = e.method!;
      } else if (e.kind == EventKind.kServiceUnregistered) {
        _registeredServices.remove(e.service);
      }
    });
    service.onIsolateEvent.listen((e) {
      if (e.kind == EventKind.kIsolateReload && !_reloads.isClosed) _reloads.add(null);
    });
    service.onEvent('ToolEvent').listen((e) {
      if (e.extensionKind == 'navigate' && !_toolEvents.isClosed) {
        _toolEvents.add((e.extensionData?.data ?? const {}).cast<String, Object?>());
      }
    });
    service.onExtensionEvent.listen((e) {
      if (e.extensionKind == 'Flutter.Frame' && !_frames.isClosed) _frames.add(null);
      if (e.extensionKind == 'Flutter.Error' && _isNew(e)) {
        final error = AppError.fromEvent((e.extensionData?.data ?? const {}).cast<String, Object?>());
        if (error != null) _errors.add(error);
      }
    });
    final stdoutText = AppErrorText();
    final stderrText = AppErrorText();
    service.onStdoutEvent.listen((e) => _onOutput(stdoutText, e));
    service.onStderrEvent.listen((e) => _onOutput(stderrText, e));
    for (final stream in [
      EventStreams.kService, EventStreams.kIsolate, 'ToolEvent', EventStreams.kExtension, //
      EventStreams.kStdout, EventStreams.kStderr,
    ]) {
      try {
        await service.streamListen(stream).timeout(const Duration(seconds: 10));
      } on RPCError catch (e) {
        if (e.code != RPCErrorKind.kStreamAlreadySubscribed.code) rethrow;
      }
    }
    await Future<void>.delayed(const Duration(milliseconds: 200));
  }

  /// Hot reload for attached sessions (no `flutter run` daemon of ours).
  /// Flutter apps must be reloaded through the `reloadSources` service the
  /// Flutter tool registers (it recompiles the kernel); the VM's own
  /// `reloadSources` is only a fallback for plain Dart VMs.
  Future<String> hotReloadViaVmService() async {
    await listenToVmStreams();
    if (_registeredServices['reloadSources'] case final method?) {
      final r = await service.callMethod(method, isolateId: isolateId);
      if (r.json?['type'] != 'Success') {
        throw StateError('hot reload failed: ${r.json}');
      }
      return 'reloaded via the Flutter tool';
    }
    final report = await service.reloadSources(isolateId);
    if (report.success != true) {
      throw StateError('reloadSources failed: ${report.json}');
    }
    await call('ext.flutter.reassemble');
    return 'reloaded via VM Service';
  }

  Future<void> dispose() async {
    await _toolEvents.close();
    await _reloads.close();
    await _frames.close();
    _errorFlush?.cancel();
    await _errors.close();
    await service.dispose();
  }
}
