/// How the running app can be made to show one of its tab screens.
///
/// Asked of the app itself: which tab host (`IndexedStack`, `TabBarView`,
/// `PageView`) holds the screen, and which destination of which navigation bar
/// demonstrably belongs to it. Read only; the tap is a separate request.
library;

/// Whether an ancestor element shows a child, asked with the framework's own
/// `debugVisitOnstageChildren`. Shared by the expressions that are evaluated in
/// the app, so it can't contain `//` comments. See `InspectorClient.rectsExpression`.
const showsFunction = '''
  bool shows(Element parent, Element child) {
    final widget = parent.widget;
    if (widget is StatelessWidget) {
      final name = widget.runtimeType.toString();
      if (name == 'Visibility' || name == 'SliverVisibility') {
        try {
          final dynamic v = widget;
          if (v.visible == false && v.maintainState == true) return false;
        } catch (_) {}
      }
      return true;
    }
    if (parent is! RenderObjectElement) return true;
    final render = parent.renderObject;
    if (render is RenderAbstractViewport || (render is RenderSliver && render is! RenderProxySliver)) return true;
    var found = false;
    parent.debugVisitOnstageChildren((c) { if (identical(c, child)) found = true; });
    return found;
  }''';

/// An answer to "how do I get to this screen": a point to tap, or why there is none.
///
/// [why], when there is no point:
///  * `notBuilt`: the screen is not in the app, and no tab host lists it;
///  * `route`: another route covers it;
///  * `hidden`: the app hides it in some other way;
///  * `noTabs`: no navigation bar matches its tab host;
///  * `unsure`: more than one could, or the match can't be proven;
///  * `disabled`: its destination is switched off;
///  * `offscreen`: its destination is scrolled out of view;
///  * `overlay`: something (a dialog, a menu) would take the tap instead.
typedef TabRoute = ({double x, double y, String? why});

const tabRouteReasons = {'notBuilt', 'route', 'hidden', 'noTabs', 'unsure', 'disabled', 'offscreen', 'overlay'};

TabRoute parseTabRoute(Object? json) {
  if (json case {'x': final num x, 'y': final num y}) return (x: x.toDouble(), y: y.toDouble(), why: null);
  final why = json is Map ? json['why'] : null;
  return (x: 0, y: 0, why: tabRouteReasons.contains(why) ? why as String : 'unsure');
}

final _name = RegExp(r'^[A-Za-z_$][\w$]*$');
final _id = RegExp(r'^[\w-]+$');

/// The expression that answers for the screen [className], at the inspector id
/// [runtimeId] when it is in the tree. [own] are the project's widget classes.
///
/// A destination belongs to a tab only when all of this holds:
///  * the bar has as many destinations as the host has children;
///  * the bar's selected index is the child the host shows now;
///  * it is the only such bar within the project widget that builds the host
///    (a wizard inside one tab must not be mistaken for the tabs). A `TabBar` with the very same controller
///    as the `TabBarView` needs neither;
///  * a hit test at the destination's centre reaches that destination.
///
/// Its lines are joined before it is sent, so it can't contain `//` comments.
String tabRouteExpression({String? runtimeId, required String className, required Iterable<String> own}) {
  if (runtimeId != null && !_id.hasMatch(runtimeId)) throw ArgumentError.value(runtimeId, 'runtimeId');
  for (final n in [className, ...own]) {
    if (!_name.hasMatch(n)) throw ArgumentError.value(n, 'class name');
  }
  String quoted(String s) => "'${s.replaceAll(r'$', r'\$')}'";
  return '''
(() {
$showsFunction
  String typeOf(Object w) => w.runtimeType.toString().split('<').first;
  Element? hiddenBy(Element element) {
    var child = element;
    Element? by;
    element.visitAncestorElements((parent) {
      if (!shows(parent, child)) { by = parent; return false; }
      child = parent;
      return true;
    });
    return by;
  }
  String covered(Element by) => typeOf(by.widget) == '_Theater' ? 'route' : 'hidden';
  Object? controllerOf(Element e) {
    final dynamic w = e.widget;
    Object? c = w.controller;
    if (c == null) {
      e.visitAncestorElements((a) {
        if (typeOf(a.widget) != '_TabControllerScope') return true;
        final dynamic scope = a.widget;
        c = scope.controller;
        return false;
      });
    }
    return c;
  }
  int? indexOf(Object? controller) {
    final dynamic c = controller;
    return c == null ? null : c.index as int;
  }
  List<Object?>? hostOf(Element e) {
    final Widget widget = e.widget;
    if (widget is IndexedStack) return [widget.children, widget.index, null];
    final dynamic w = widget;
    final name = typeOf(widget);
    if (name == 'TabBarView') {
      final c = controllerOf(e);
      return [w.children, indexOf(c), c];
    }
    if (name == 'PageView' && typeOf(w.childrenDelegate) == 'SliverChildListDelegate') {
      final dynamic c = w.controller;
      return [w.childrenDelegate.children, c != null && c.hasClients == true ? (c.page as double?)?.round() : null, null];
    }
    return null;
  }
  List<Object?>? navOf(Element e) {
    final dynamic w = e.widget;
    switch (typeOf(e.widget)) {
      case 'NavigationBar':
        return [[for (final dynamic d in w.destinations) <Object?>[d]], w.selectedIndex, null, (int i) => typeOf(w.destinations[i]) != 'NavigationDestination' || w.destinations[i].enabled == true];
      case 'NavigationRail':
        return [[for (final dynamic d in w.destinations) <Object?>[d.icon, d.selectedIcon]], w.selectedIndex, null, (int i) => w.destinations[i].disabled != true];
      case 'BottomNavigationBar':
      case 'CupertinoTabBar':
        return [[for (final dynamic d in w.items) <Object?>[d.icon, d.activeIcon]], w.currentIndex, null, (int i) => w.onTap != null];
      case 'TabBar':
        final c = controllerOf(e);
        return [[for (final dynamic d in w.tabs) <Object?>[d]], indexOf(c), c, (int i) => true];
    }
    return null;
  }
  String answer() {
    String no(String why) => jsonEncode({'why': why});
    final own = <String>{${own.map(quoted).join(',')}};
    Element? target;
    final Object? o = ${runtimeId == null ? 'null' : "WidgetInspectorService.instance.toObject('$runtimeId')"};
    if (o is Element && o.mounted) target = o;
    Element? host;
    var index = -1;
    if (target != null) {
      final path = <Widget>[target.widget];
      target.visitAncestorElements((a) {
        final h = hostOf(a);
        if (h != null) {
          final kids = h[0] as List<Widget>;
          final at = [for (var i = 0; i < kids.length; i++) if (path.any((w) => identical(w, kids[i]))) i];
          if (at.length == 1 && h[1] != at.first) { host = a; index = at.first; }
        }
        path.add(a.widget);
        return true;
      });
      if (host == null) {
        final by = hiddenBy(target);
        return no(by == null ? 'hidden' : covered(by));
      }
    } else {
      final hosts = <Element>[];
      void look(Element e) {
        final h = hostOf(e);
        if (h != null && (h[0] as List<Widget>).where((w) => typeOf(w) == ${quoted(className)}).length == 1) hosts.add(e);
        e.visitChildren(look);
      }
      WidgetsBinding.instance.rootElement!.visitChildren(look);
      if (hosts.length != 1) return no(hosts.isEmpty ? 'notBuilt' : 'unsure');
      host = hosts.single;
      index = (hostOf(host!)![0] as List<Widget>).indexWhere((w) => typeOf(w) == ${quoted(className)});
    }
    final info = hostOf(host!)!;
    final count = (info[0] as List<Widget>).length;
    final shown = info[1];
    final controller = info[2];
    if (shown == null) return no('unsure');
    var from = host!;
    var strict = false;
    var unsure = false;
    var navs = <Element>[];
    host!.visitAncestorElements((a) {
      final same = <Element>[];
      void look(Element e) {
        if (identical(e, from)) return;
        final n = navOf(e);
        if (n != null && (n[0] as List).length == count && n[1] == shown) {
          if (controller != null && identical(n[2], controller)) {
            same.add(e);
          } else if (!strict && (controller == null || n[2] == null)) {
            navs.add(e);
          }
        }
        e.visitChildren(look);
      }
      a.visitChildren(look);
      from = a;
      if (same.isNotEmpty) { navs = same; return false; }
      if (own.contains(typeOf(a.widget))) {
        if (controller == null || navs.isNotEmpty) { unsure = navs.isEmpty; return false; }
        strict = true;
      }
      return true;
    });
    if (navs.length > 1) {
      final showing = [for (final n in navs) if (hiddenBy(n) == null) n];
      if (showing.isNotEmpty) navs = showing;
    }
    if (navs.isEmpty) return no(unsure ? 'unsure' : 'noTabs');
    if (navs.length > 1) return no('unsure');
    final nav = navs.single;
    final by = hiddenBy(nav);
    if (by != null) return no(covered(by));
    final n = navOf(nav)!;
    if ((n[3] as Function)(index) != true) return no('disabled');
    final wanted = (n[0] as List)[index] as List<Object?>;
    final places = <Element>[];
    void find(Element e) {
      if (wanted.any((w) => identical(w, e.widget))) places.add(e);
      e.visitChildren(find);
    }
    nav.visitChildren(find);
    final RenderObject? spot = places.length == 1 ? places.single.renderObject : null;
    final RenderObject? bar = nav.renderObject;
    if (spot is! RenderBox || !spot.hasSize || bar is! RenderBox) return no('unsure');
    final within = <Object>{};
    for (RenderObject? p = spot; p != null && !identical(p, bar); p = p.parent) { within.add(p); }
    Offset centre(RenderBox b) => MatrixUtils.transformPoint(b.getTransformTo(null), b.size.center(Offset.zero));
    bool reaches(Offset at, bool Function(Object) accept) {
      final hit = BoxHitTestResult();
      WidgetsBinding.instance.hitTestInView(hit, at, 0);
      return hit.path.any((e) => accept(e.target));
    }
    final at = centre(spot);
    if (reaches(at, within.contains)) return jsonEncode({'x': at.dx, 'y': at.dy});
    return no(reaches(centre(bar), (t) => identical(t, bar)) ? 'offscreen' : 'overlay');
  }
  return answer();
})()''';
}
