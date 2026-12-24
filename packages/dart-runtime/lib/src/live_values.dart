/// One value shown in the running app without changing its code.
///
/// [kind]: `opacity` (0 to 1), `fill` (the background of a Container, Card,
/// button, …) or `ink` (text and icons). Colours are ARGB.
class LiveValue {
  const LiveValue(this.runtimeId, this.kind, this.value);
  final String runtimeId;
  final String kind;
  final num value;

  static const kinds = {'opacity', 'fill', 'ink'};

  Map<String, Object?> toJson() => {'id': runtimeId, 'kind': kind, 'value': value};
}

const liveExtension = 'ext.widgetloom.live';

/// Evaluated once in `widget_inspector.dart`: registers [liveExtension], which
/// makes the app show exactly the values it is given and puts back the rest.
///
/// The values go to the render objects, so nothing is rebuilt. Going back asks
/// the widget itself (`updateRenderObject`), which is right even when the app
/// or a hot reload changed it in between.
///
/// Without an `Opacity` around the widget, a [RenderOpacity] is put between it
/// and its parent. The elements don't know about that one, so it is taken out
/// before every build and put back after the frame.
///
/// Its lines are joined before it is evaluated: no `//` comments inside.
const liveSource = r'''
(() {
  final entries = <Map<String, Object?>>[];

  bool swap(RenderObject? host, RenderBox out, RenderBox into, void Function() between) {
    if (host is RenderFlex) {
      final old = out.parentData as FlexParentData;
      final flex = old.flex, fit = old.fit, after = old.previousSibling;
      host.remove(out);
      between();
      host.insert(into, after: after);
      (into.parentData as FlexParentData)..flex = flex..fit = fit;
    } else if (host is RenderStack) {
      final old = out.parentData as StackParentData;
      final left = old.left, top = old.top, right = old.right, bottom = old.bottom, width = old.width, height = old.height, after = old.previousSibling;
      host.remove(out);
      between();
      host.insert(into, after: after);
      (into.parentData as StackParentData)..left = left..top = top..right = right..bottom = bottom..width = width..height = height;
    } else if (host is RenderWrap) {
      final after = (out.parentData as WrapParentData).previousSibling;
      host.remove(out);
      between();
      host.insert(into, after: after);
    } else if (host is RenderObjectWithChildMixin) {
      final dynamic single = host;
      single.child = null;
      between();
      single.child = into;
    } else {
      return false;
    }
    return true;
  }

  void takeOut(Map<String, Object?> e) {
    final extra = e['extra'] as RenderOpacity?;
    e['extra'] = null;
    final inner = extra?.child;
    if (extra == null || inner == null) return;
    try {
      if (!swap(extra.parent, extra, inner, () { extra.child = null; })) extra.child = null;
    } catch (_) {}
  }

  void back(Map<String, Object?> e) {
    takeOut(e);
    for (final x in e['touched'] as Set<RenderObjectElement>) {
      try {
        if (x.mounted) (x.widget as RenderObjectWidget).updateRenderObject(x, x.renderObject);
      } catch (_) {}
    }
  }

  String nameOf(Element x) => x.widget.runtimeType.toString().split('<').first;

  bool show(Map<String, Object?> e) {
    final element = e['element'] as Element;
    if (!element.mounted) return false;
    final touched = e['touched'] as Set<RenderObjectElement>;
    if (e['kind'] == 'opacity') {
      final value = (e['value'] as num).toDouble();
      Element? own = element;
      if (element.widget is! Opacity) {
        element.visitAncestorElements((a) { own = a; return false; });
      }
      if (own is RenderObjectElement && own!.widget is Opacity) {
        touched.add(own as RenderObjectElement);
        (own!.renderObject as RenderOpacity).opacity = value;
        return true;
      }
      final extra = e['extra'] as RenderOpacity?;
      if (extra != null) {
        extra.opacity = value;
        return true;
      }
      final root = element.renderObject;
      if (root is! RenderBox) return false;
      final added = RenderOpacity(opacity: value);
      if (!swap(root.parent, root, added, () { added.child = root; })) return false;
      e['extra'] = added;
      return true;
    }
    final color = Color((e['value'] as num).toInt());
    var shown = false;
    if (e['kind'] == 'fill') {
      Object? content;
      if (nameOf(element) == 'Container') content = (element.widget as dynamic).child;
      void look(Element x) {
        if (shown || (content != null && identical(x.widget, content))) return;
        if (x is RenderObjectElement) {
          final r = x.renderObject;
          final w = x.widget;
          final Object? box = nameOf(x) == 'DecoratedBox' ? (w as dynamic).decoration : null;
          if (box is BoxDecoration && (r as RenderDecoratedBox).position == DecorationPosition.background) {
            r.decoration = box.copyWith(color: color);
            shown = true;
          } else if (w is PhysicalModel || w is PhysicalShape || w is ColoredBox) {
            (r as dynamic).color = color;
            shown = true;
          }
          if (shown) {
            touched.add(x);
            return;
          }
        }
        x.visitChildElements(look);
      }
      look(element);
      return shown;
    }
    final all = nameOf(element) == 'Text' || nameOf(element) == 'Icon';
    Color? inherited;
    void ink(Element x) {
      if (!all && inherited == null && nameOf(x) == 'DefaultTextStyle') inherited = (x.widget as dynamic).style.color as Color?;
      final w = x.widget;
      if (w is RichText && x is RenderObjectElement && w.text is TextSpan) {
        final s = w.text as TextSpan;
        if (all || (inherited != null && s.style?.color == inherited)) {
          touched.add(x);
          (x.renderObject as RenderParagraph).text = TextSpan(text: s.text, children: s.children, style: (s.style ?? const TextStyle()).copyWith(color: color), recognizer: s.recognizer, semanticsLabel: s.semanticsLabel);
          shown = true;
        }
      }
      x.visitChildElements(ink);
    }
    ink(element);
    return shown;
  }

  bool tryShow(Map<String, Object?> e) {
    try {
      return show(e);
    } catch (_) {
      return false;
    }
  }

  final owner = WidgetsBinding.instance.buildOwner!;
  final scheduled = owner.onBuildScheduled;
  owner.onBuildScheduled = () {
    for (final e in entries) { takeOut(e); }
    scheduled?.call();
  };
  WidgetsBinding.instance.addPersistentFrameCallback((_) {
    if (entries.isEmpty) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      entries.removeWhere((e) => !(e['element'] as Element).mounted);
      for (final e in entries) { tryShow(e); }
    });
  });

  developer.registerExtension('ext.widgetloom.live', (method, p) async {
    try {
      final next = <Map<String, Object?>>[];
      for (final v in jsonDecode(p['values']!) as List) {
        Object? o;
        try { o = WidgetInspectorService.instance.toObject(v['id'] as String); } catch (_) {}
        if (o is! Element || !o.mounted) continue;
        final old = entries.where((e) => identical(e['element'], o) && e['kind'] == v['kind']);
        next.add((old.isEmpty ? <String, Object?>{'element': o, 'kind': v['kind'], 'touched': <RenderObjectElement>{}} : old.first)..['value'] = v['value']);
      }
      for (final e in entries) { if (!next.contains(e)) back(e); }
      entries.clear();
      entries.addAll(next);
      var shown = 0;
      for (final e in entries) { if (tryShow(e)) shown++; }
      if (WidgetsBinding.instance.hasScheduledFrame) {
        await WidgetsBinding.instance.endOfFrame.timeout(const Duration(milliseconds: 500), onTimeout: () {});
      }
      return developer.ServiceExtensionResponse.result(jsonEncode({'shown': shown}));
    } catch (e) {
      return developer.ServiceExtensionResponse.result(jsonEncode({'error': e.toString()}));
    }
  });
  return 'ok';
})()''';
