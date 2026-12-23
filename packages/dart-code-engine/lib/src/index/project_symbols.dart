import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/constant/value.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/type.dart';
import 'package:path/path.dart' as p;

import '../engine.dart' show isGeneratedFile;
import '../transforms/color_literals.dart';
import '../transforms/edit_context.dart' show findNamedArgument;
import '../transforms/flutter_types.dart';
import '../transforms/previews.dart' show isPreviewAnnotation;

/// Read-only index of a package's own widgets, screens and colour tokens,
/// for the sidebar (Studio S4). Built from resolved units of `lib/`; never
/// writes.
class ProjectSymbols {
  ProjectSymbols({
    required this.packageRoot,
    required this.packageName,
    required this.components,
    required this.screens,
    required this.colors,
    required this.colorSchemeRoles,
    required this.fileCount,
    required this.elapsedMs,
  });

  final String packageRoot;
  final String? packageName;
  final List<ProjectComponent> components;
  final List<ProjectScreen> screens;
  final List<ProjectColor> colors;

  /// `Theme.of(context).colorScheme.<role>` reads in `lib/`, most used first.
  /// Their values depend on the running theme, so none is given.
  final List<({String role, int uses})> colorSchemeRoles;
  final int fileCount;
  final int elapsedMs;

  Map<String, Object?> toJson() => {
        'ok': true,
        'packageRoot': packageRoot,
        'packageName': packageName,
        'components': [for (final c in components) c.toJson()],
        'screens': [for (final s in screens) s.toJson()],
        'colors': [for (final c in colors) c.toJson()],
        'colorSchemeRoles': [
          for (final r in colorSchemeRoles) {'role': r.role, 'uses': r.uses}
        ],
        'fileCount': fileCount,
        'elapsedMs': elapsedMs,
      };
}

/// Where a declaration is: absolute path, package-relative path (posix) and
/// the 1-based position of its name.
class SymbolLocation {
  SymbolLocation(this.file, this.relPath, this.line, this.column);

  final String file;
  final String relPath;
  final int line;
  final int column;

  Map<String, Object?> toJson() =>
      {'file': file, 'relPath': relPath, 'line': line, 'column': column};
}

class ProjectComponent {
  ProjectComponent(this.name, this.kind, this.location, this.uses);

  final String name;

  /// `stateless` or `stateful`.
  final String kind;
  final SymbolLocation location;

  /// Places in `lib/` that use it: each constructor call (`Name(...)`) and
  /// each constructor passed on (`Name.new`) counts once, however many
  /// widgets it makes. Previews are no place (see `isPreviewCode`). Every
  /// panel shows this number.
  final int uses;

  String get id => 'component:${location.relPath}#$name';

  Map<String, Object?> toJson() =>
      {'id': id, 'name': name, 'kind': kind, ...location.toJson(), 'uses': uses};
}

/// Why a widget counts as a screen.
/// - `scaffold`: its `build` returns a `Scaffold` (or `CupertinoPageScaffold`).
/// - `route`: it is the page of a route (`MaterialPageRoute(builder: …)`,
///   `routes: {…}`, `home:`).
/// - `tab`: it is a tab of a `Scaffold` body (a child of an `IndexedStack`,
///   `PageView` or `TabBarView` that is the body).
class ProjectScreen {
  ProjectScreen(this.component, this.reasons, {this.needs = const [], this.opensFrom = const []});

  final ProjectComponent component;
  final List<String> reasons;

  /// Names of the data its constructor requires (`drink`), callbacks left out.
  final List<String> needs;

  /// Where the project's code opens it as a route.
  final List<ScreenOpener> opensFrom;

  Map<String, Object?> toJson() => {
        'id': component.id,
        'name': component.name,
        ...component.location.toJson(),
        'reasons': reasons,
        if (needs.isNotEmpty) 'needs': needs,
        if (opensFrom.isNotEmpty) 'opensFrom': [for (final o in opensFrom) {'widget': o.widget, if (o.tap != null) 'tap': o.tap}],
      };
}

/// Code that opens a route: the project widget it is in, and the widget whose
/// callback (`onTap:`) does it, when it is written right there.
typedef ScreenOpener = ({String widget, String? tap});

/// A colour written out where one of the project's own has the same value.
typedef ColorCopy = ({SymbolLocation location, int offset, int length, String text, String value});

class ProjectColor {
  ProjectColor({
    required this.owner,
    required this.field,
    required this.location,
    required this.value,
    required this.source,
    required this.uses,
    this.sites = const [],
    this.copies = const [],
  });

  /// Enclosing class, or null for a top-level constant.
  final String? owner;
  final String field;
  final SymbolLocation location;

  /// `#AARRGGBB`, or null when the constant could not be evaluated.
  final String? value;

  /// The initializer as written, e.g. `Color(0xFF3E2723)`.
  final String source;

  /// References to the constant in `lib/`, previews left out.
  final int uses;

  /// Where those references are (file, line, column), in file order; at most [maxSites].
  final List<SymbolLocation> sites;

  /// Colours in `lib/` that are written out and have this value, in file order.
  final List<ColorCopy> copies;

  static const maxSites = 200;

  String get name => owner == null ? field : '$owner.$field';
  String get id => 'color:${location.relPath}#$name';

  Map<String, Object?> toJson() => {
        'id': id,
        'name': name,
        'owner': owner,
        'field': field,
        ...location.toJson(),
        'value': value,
        'source': source,
        'uses': uses,
        'sites': [for (final s in sites) {'relPath': s.relPath, 'line': s.line, 'column': s.column}],
        if (copies.isNotEmpty) ...{
          'copies': [
            for (final c in copies.take(maxSites))
              {'relPath': c.location.relPath, 'line': c.location.line, 'column': c.location.column, 'text': c.text},
          ],
          'copyCount': copies.length,
        },
      };
}

const _frameworkUri = 'package:flutter/src/widgets/framework.dart';
const _scaffolds = {'Scaffold', 'CupertinoPageScaffold'};
const _tabHosts = {'IndexedStack', 'PageView', 'TabBarView'};

String _key(Element element) =>
    '${element.library?.uri}#${element.name}';

String? _widgetKind(InterfaceElement element) {
  for (final t in element.allSupertypes) {
    final e = t.element;
    if (e.library.uri.toString() != _frameworkUri) continue;
    if (e.name == 'StatelessWidget') return 'stateless';
    if (e.name == 'StatefulWidget') return 'stateful';
  }
  return null;
}

bool _isColorType(DartType? type) {
  if (type is! InterfaceType) return false;
  bool isColor(InterfaceType t) =>
      t.element.name == 'Color' && t.element.library.uri.toString() == 'dart:ui';
  return isColor(type) || type.element.allSupertypes.any(isColor);
}

/// The `State<X>` class a declaration extends, as X's key.
String? _stateOf(ClassElement element) {
  for (InterfaceType? t = element.supertype; t != null; t = t.element.supertype) {
    if (t.element.name == 'State' && t.element.library.uri.toString() == _frameworkUri) {
      final arg = t.typeArguments.firstOrNull;
      return arg is InterfaceType ? _key(arg.element) : null;
    }
  }
  return null;
}

DartObject? _field(DartObject? object, String name) {
  for (var o = object; o != null; o = o.getField('(super)')) {
    final f = o.getField(name);
    if (f != null) return f;
  }
  return null;
}

/// `#AARRGGBB` of a constant `Color`, from its `a r g b` doubles (Flutter
/// 3.27+) or its `value` int (older SDKs).
String? colorHex(DartObject? object, {int? shade}) {
  if (object == null) return null;
  if (shade != null) {
    final swatch = _field(object, '_swatch')?.toMapValue() ?? const {};
    for (final MapEntry(:key, :value) in swatch.entries) {
      if (key?.toIntValue() == shade) return colorHex(value);
    }
    return null;
  }
  int? argb;
  final value = _field(object, 'value')?.toIntValue();
  if (value != null) {
    argb = value;
  } else {
    int channel(String n) => ((_field(object, n)?.toDoubleValue() ?? double.nan) * 255).round();
    final a = _field(object, 'a')?.toDoubleValue();
    if (a == null) return null;
    argb = (channel('a') << 24) | (channel('r') << 16) | (channel('g') << 8) | channel('b');
  }
  return '#${(argb & 0xFFFFFFFF).toRadixString(16).padLeft(8, '0').toUpperCase()}';
}

Expression _strip(Expression e) {
  var x = e;
  while (x is ParenthesizedExpression) {
    x = x.expression;
  }
  return x;
}

/// Expressions a function body returns, not counting nested closures.
List<Expression> returnedExpressions(FunctionBody body) {
  if (body is ExpressionFunctionBody) return [body.expression];
  final out = <Expression>[];
  body.accept(_ReturnCollector(out));
  return out;
}

class _ReturnCollector extends RecursiveAstVisitor<void> {
  _ReturnCollector(this.out);
  final List<Expression> out;

  @override
  void visitFunctionExpression(FunctionExpression node) {}

  @override
  void visitFunctionDeclarationStatement(FunctionDeclarationStatement node) {}

  @override
  void visitReturnStatement(ReturnStatement node) {
    if (node.expression case final e?) out.add(e);
  }
}

class _Declared {
  _Declared(this.element, this.kind, this.location);
  final ClassElement element;
  final String kind;
  final SymbolLocation location;
}

/// Builds [ProjectSymbols] from resolved units of a package's `lib/`.
ProjectSymbols indexUnits({
  required String packageRoot,
  required String? packageName,
  required List<ResolvedUnitResult> units,
  required int elapsedMs,
}) {
  SymbolLocation at(ResolvedUnitResult unit, int offset) {
    final loc = unit.lineInfo.getLocation(offset);
    return SymbolLocation(unit.path, p.posix.joinAll(p.split(p.relative(unit.path, from: packageRoot))),
        loc.lineNumber, loc.columnNumber);
  }

  // Pass 1: declarations.
  final widgets = <String, _Declared>{};
  final buildOf = <String, MethodDeclaration>{};
  final colorDecls = <String, ({String? owner, String field, SymbolLocation location, String? value, String source})>{};
  for (final unit in units) {
    final generated = isGeneratedFile(unit.path, unit.content);
    for (final decl in unit.unit.declarations) {
      if (decl is ClassDeclaration) {
        final element = decl.declaredFragment?.element;
        if (element == null) continue;
        final build = decl.body.members
            .whereType<MethodDeclaration>()
            .where((m) => m.name.lexeme == 'build' && !m.isStatic)
            .firstOrNull;
        final kind = _widgetKind(element);
        if (kind != null && !element.isAbstract && !generated) {
          widgets[_key(element)] = _Declared(element, kind, at(unit, decl.namePart.typeName.offset));
          if (kind == 'stateless' && build != null) buildOf[_key(element)] = build;
        }
        if (_stateOf(element) case final widget? when build != null) buildOf[widget] = build;
        for (final field in decl.body.members.whereType<FieldDeclaration>()) {
          if (!field.isStatic || !field.fields.isConst) continue;
          for (final v in field.fields.variables) {
            _addColor(colorDecls, v, element.name, unit, at);
          }
        }
      } else if (decl is TopLevelVariableDeclaration && decl.variables.isConst) {
        for (final v in decl.variables.variables) {
          _addColor(colorDecls, v, null, unit, at);
        }
      }
    }
  }

  // Pass 2: uses, colour reads and screens.
  final uses = <String, int>{};
  final colorUses = <String, int>{};
  final colorSites = <String, List<SymbolLocation>>{};
  final roles = <String, int>{};
  final reasons = <String, Set<String>>{};
  final openers = <String, Set<ScreenOpener>>{};
  final copies = <ColorCopy>[];
  for (final unit in units) {
    if (unit.path.endsWith('.previews.dart')) continue;
    final generated = isGeneratedFile(unit.path, unit.content);
    unit.unit.accept(_UseCollector(
      widgets: widgets.keys.toSet(),
      colors: colorDecls.keys.toSet(),
      uses: uses,
      colorUses: colorUses,
      colorSites: colorSites,
      locate: (offset) => at(unit, offset),
      written: generated
          ? null
          : (e, value) => copies.add((
                location: at(unit, e.offset),
                offset: e.offset,
                length: e.length,
                text: unit.content.substring(e.offset, e.end),
                value: value,
              )),
      roles: roles,
      reasons: reasons,
      openers: openers,
    ));
  }
  for (final entry in buildOf.entries) {
    if (!widgets.containsKey(entry.key)) continue;
    final body = entry.value.body;
    if (returnedExpressions(body).any((e) {
      final t = FlutterType.ofExpression(_strip(e));
      return t != null && t.isFlutter && _scaffolds.contains(t.name);
    })) {
      (reasons[entry.key] ??= {}).add('scaffold');
    }
  }

  final components = <String, ProjectComponent>{
    for (final MapEntry(:key, :value) in widgets.entries)
      key: ProjectComponent(value.element.name ?? '?', value.kind, value.location, uses[key] ?? 0),
  };
  int byPlace(SymbolLocation a, SymbolLocation b) {
    final f = a.relPath.compareTo(b.relPath);
    return f != 0 ? f : a.line.compareTo(b.line);
  }

  const reasonOrder = ['scaffold', 'route', 'tab'];
  final screens = [
    for (final MapEntry(:key, :value) in reasons.entries)
      if (components[key] case final c?)
        ProjectScreen(c, reasonOrder.where(value.contains).toList(),
            needs: _needs(widgets[key]!.element), opensFrom: [...?openers[key]]),
  ]..sort((a, b) => byPlace(a.component.location, b.component.location));

  return ProjectSymbols(
    packageRoot: packageRoot,
    packageName: packageName,
    components: components.values.toList()..sort((a, b) => a.name.compareTo(b.name)),
    screens: screens,
    colors: [
      for (final MapEntry(:key, :value) in colorDecls.entries)
        ProjectColor(
          owner: value.owner,
          field: value.field,
          location: value.location,
          value: value.value,
          source: value.source,
          uses: colorUses[key] ?? 0,
          sites: colorSites[key] ?? const [],
          copies: [for (final c in copies) if (c.value == value.value) c],
        ),
    ]..sort((a, b) => byPlace(a.location, b.location)),
    colorSchemeRoles: [
      for (final MapEntry(:key, :value) in roles.entries) (role: key, uses: value),
    ]..sort((a, b) => b.uses != a.uses ? b.uses.compareTo(a.uses) : a.role.compareTo(b.role)),
    fileCount: units.length,
    elapsedMs: elapsedMs,
  );
}

/// The data the unnamed constructor requires: no key, no callbacks.
List<String> _needs(ClassElement element) => [
      for (final p in element.unnamedConstructor?.formalParameters ?? const <FormalParameterElement>[])
        if (p.isRequired && p.type is! FunctionType && p.type.alias == null && p.name != 'key' && p.name != null) p.name!,
    ];

String _variableKey(Element element) {
  final owner = element.enclosingElement;
  final prefix = owner is InterfaceElement ? '${owner.name}.' : '';
  return '${element.library?.uri}#$prefix${element.name}';
}

void _addColor(
  Map<String, ({String? owner, String field, SymbolLocation location, String? value, String source})> out,
  VariableDeclaration v,
  String? owner,
  ResolvedUnitResult unit,
  SymbolLocation Function(ResolvedUnitResult, int) at,
) {
  final element = v.declaredFragment?.element;
  if (element is! VariableElement || !_isColorType(element.type)) return;
  final init = v.initializer;
  out[_variableKey(element)] = (
    owner: owner,
    field: v.name.lexeme,
    location: at(unit, v.name.offset),
    value: colorHex(element.computeConstantValue()),
    source: init == null ? '' : unit.content.substring(init.offset, init.end),
  );
}

class _UseCollector extends RecursiveAstVisitor<void> {
  _UseCollector({
    required this.widgets,
    required this.colors,
    required this.uses,
    required this.colorUses,
    required this.colorSites,
    required this.locate,
    required this.written,
    required this.roles,
    required this.reasons,
    required this.openers,
  });

  final Map<String, Set<ScreenOpener>> openers;
  final Set<String> widgets;
  final Set<String> colors;
  final Map<String, int> uses;
  final Map<String, int> colorUses;
  final Map<String, List<SymbolLocation>> colorSites;
  final SymbolLocation Function(int offset) locate;

  /// Told of each colour written out, with its value.
  final void Function(Expression e, String value)? written;
  final Map<String, int> roles;
  final Map<String, Set<String>> reasons;

  /// The project widget [e] constructs, as its key.
  String? _created(Expression? e) {
    if (e == null) return null;
    final x = _strip(e);
    if (x is! InstanceCreationExpression) return null;
    final type = x.staticType;
    if (type is! InterfaceType) return null;
    final key = _key(type.element);
    return widgets.contains(key) ? key : null;
  }

  void _mark(String? key, String reason) {
    if (key != null) (reasons[key] ??= {}).add(reason);
  }

  void _markBuilder(Expression? e, String reason, {bool pushed = false}) {
    final x = e == null ? null : _strip(e);
    if (x is FunctionExpression) {
      for (final r in returnedExpressions(x.body)) {
        final key = _created(r);
        _mark(key, reason);
        if (key == null || !pushed) continue;
        if (_opener(x) case final opener?) (openers[key] ??= {}).add(opener);
      }
    }
  }

  /// Who runs [node]: the widget whose `on…:` callback holds it, and the project widget around that.
  ScreenOpener? _opener(AstNode node) {
    String? tap;
    for (AstNode? n = node; n != null; n = n.parent) {
      if (tap == null && n is NamedArgument && n.name.lexeme.startsWith('on')) {
        final call = n.parent?.parent;
        if (call is InstanceCreationExpression) tap = call.staticType?.element?.name;
      }
      if (n is! ClassDeclaration) continue;
      final element = n.declaredFragment?.element;
      if (element == null) return null;
      final key = _stateOf(element) ?? _key(element);
      return widgets.contains(key) ? (widget: key.split('#').last, tap: tap) : null;
    }
    return null;
  }

  /// Previews show widgets to the developer; the app itself uses nothing there.
  @override
  void visitFunctionDeclaration(FunctionDeclaration node) {
    if (!node.metadata.any(isPreviewAnnotation)) super.visitFunctionDeclaration(node);
  }

  @override
  void visitMethodDeclaration(MethodDeclaration node) {
    if (!node.metadata.any(isPreviewAnnotation)) super.visitMethodDeclaration(node);
  }

  @override
  void visitConstructorDeclaration(ConstructorDeclaration node) {
    if (!node.metadata.any(isPreviewAnnotation)) super.visitConstructorDeclaration(node);
  }

  @override
  void visitConstructorReference(ConstructorReference node) {
    final cls = node.constructorName.element?.enclosingElement;
    if (cls != null) _use(_key(cls));
    super.visitConstructorReference(node);
  }

  void _use(String key) {
    if (widgets.contains(key)) uses[key] = (uses[key] ?? 0) + 1;
  }

  /// The definition of a colour of the project is no copy of another one.
  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    final element = node.declaredFragment?.element;
    if (element != null && colors.contains(_variableKey(element))) {
      final outer = _defining;
      _defining = true;
      super.visitVariableDeclaration(node);
      _defining = outer;
    } else {
      super.visitVariableDeclaration(node);
    }
  }

  bool _defining = false;

  /// Reports [e] when it writes a colour out that a plain colour can replace.
  bool _writes(Expression e) {
    if (written == null || _defining) return false;
    final value = writtenColor(e);
    if (value == null) return false;
    final type = FlutterType.ofExpression(e);
    // A colour with shades only counts where a plain one is asked for.
    if (type != null && isSwatch(type) && !_plainColorWanted(e)) return false;
    written!(e, value);
    return true;
  }

  static bool _plainColorWanted(Expression e) {
    AstNode at = e;
    while (at.parent is ConditionalExpression || at.parent is ParenthesizedExpression) {
      at = at.parent!;
    }
    final argument = at.parent is NamedArgument ? at.parent! : at;
    if (argument is! Argument) return false;
    final wanted = FlutterType.of(argument.correspondingParameter?.type);
    return wanted != null && wanted.libraryUri == 'dart:ui' && wanted.name == 'Color';
  }

  @override
  void visitIndexExpression(IndexExpression node) {
    if (!_writes(node)) super.visitIndexExpression(node);
  }

  @override
  void visitInstanceCreationExpression(InstanceCreationExpression node) {
    if (_writes(node)) return;
    final type = node.staticType;
    if (type is InterfaceType) {
      final key = _key(type.element);
      _use(key);
      final t = FlutterType.of(type);
      final name = type.element.name ?? '';
      Expression? arg(String n) => findNamedArgument(node.argumentList, n)?.argumentExpression;
      if (t != null && t.isFlutter && _scaffolds.contains(t.name)) {
        final body = arg('body');
        final host = body == null ? null : _strip(body);
        final hostType = host is InstanceCreationExpression ? FlutterType.of(host.staticType) : null;
        if (host is InstanceCreationExpression && hostType != null && hostType.isFlutter && _tabHosts.contains(hostType.name)) {
          final children = findNamedArgument(host.argumentList, 'children')?.argumentExpression;
          if (children is ListLiteral) {
            for (final c in children.elements.whereType<Expression>()) {
              _mark(_created(c), 'tab');
            }
          }
        }
      }
      final flutterRoute = t != null && t.isFlutter && (name.endsWith('Route') || name.endsWith('Page'));
      if (flutterRoute || name == 'GoRoute') {
        _markBuilder(arg('builder'), 'route', pushed: flutterRoute);
        _markBuilder(arg('pageBuilder'), 'route', pushed: flutterRoute);
        _mark(_created(arg('child')), 'route');
      }
      if (t != null && t.isFlutter && (t.name == 'MaterialApp' || t.name == 'CupertinoApp' || t.name == 'WidgetsApp')) {
        _mark(_created(arg('home')), 'route');
        final routes = arg('routes');
        if (routes is SetOrMapLiteral) {
          for (final entry in routes.elements.whereType<MapLiteralEntry>()) {
            _markBuilder(entry.value, 'route');
          }
        }
      }
    }
    super.visitInstanceCreationExpression(node);
  }

  void _colorRef(Element? element, int offset) {
    if (element == null) return;
    final variable = element is PropertyAccessorElement ? element.variable : element;
    final key = _variableKey(variable);
    if (!colors.contains(key)) return;
    colorUses[key] = (colorUses[key] ?? 0) + 1;
    final sites = colorSites[key] ??= [];
    if (sites.length < ProjectColor.maxSites) sites.add(locate(offset));
  }

  void _role(Expression target, String name) {
    final t = FlutterType.ofExpression(target);
    if (t != null && t.isFlutter && t.name == 'ColorScheme') roles[name] = (roles[name] ?? 0) + 1;
  }

  @override
  void visitSimpleIdentifier(SimpleIdentifier node) {
    if (!node.inDeclarationContext()) _colorRef(node.element, node.offset);
    super.visitSimpleIdentifier(node);
  }

  @override
  void visitPrefixedIdentifier(PrefixedIdentifier node) {
    _writes(node);
    _role(node.prefix, node.identifier.name);
    super.visitPrefixedIdentifier(node);
  }

  @override
  void visitPropertyAccess(PropertyAccess node) {
    if (_writes(node)) return;
    if (node.target case final target?) _role(target, node.propertyName.name);
    super.visitPropertyAccess(node);
  }
}
