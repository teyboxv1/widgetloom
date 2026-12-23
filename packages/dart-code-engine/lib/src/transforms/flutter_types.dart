import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/type.dart';

/// Identity of a resolved Flutter type, checked via the element model (never
/// by matching the source text).
class FlutterType {
  const FlutterType(this.name, this.libraryUri);

  final String name;
  final String libraryUri;

  bool get isFlutter => libraryUri.startsWith('package:flutter/');

  static FlutterType? of(DartType? type) {
    if (type is! InterfaceType) return null;
    final element = type.element;
    final name = element.name;
    if (name == null) return null;
    return FlutterType(name, element.library.uri.toString());
  }

  static FlutterType? ofExpression(Expression e) => of(e.staticType);

  /// True if [e] is statically a Flutter (or `dart:ui`, e.g. `FontWeight`,
  /// `Color`) type named one of [names].
  static bool expressionIs(Expression e, Set<String> names) {
    final t = ofExpression(e);
    return t != null &&
        (t.isFlutter || t.libraryUri == 'dart:ui') &&
        names.contains(t.name);
  }
}

const _structure = {'deleteWidget', 'wrapWidget', 'setVisible', 'setOpacity'};
const _decorated = {'setBorder', 'setShadow'};
const _unwrap = {'unwrapWidget'};
const _insert = {'insertWidget', 'reorderChild', 'moveWidget'};

/// Supported widgets and the operations each accepts. Mirrored by
/// `colorArguments` in packages/protocol for the panel's controls.
const supportedWidgets = <String, Set<String>>{
  'Padding': {..._structure, ..._unwrap, 'setPadding'},
  'Container': {..._structure, ..._unwrap, 'setPadding', 'setDimension', 'setSize', 'setColor', 'setMargin', 'setAlignment2D', 'setRadius', 'moveWidget', ..._decorated, 'setClip'},
  'DecoratedBox': {..._structure, ..._unwrap, 'setRadius', ..._decorated},
  'Visibility': {..._structure, ..._unwrap},
  'Opacity': {..._structure, ..._unwrap},
  'ClipRRect': {..._structure, ..._unwrap, 'setRadius'},
  'SizedBox': {..._structure, ..._unwrap, 'setDimension', 'setSize', 'moveWidget'},
  'Center': {..._structure, ..._unwrap},
  'Align': {..._structure, ..._unwrap, 'setAlignment2D'},
  'Expanded': {..._structure, ..._unwrap, 'setFlex'},
  'Flexible': {..._structure, ..._unwrap, 'setFlex'},
  'Text': {..._structure, 'setText', 'setTextStyle', 'setTextLayout', 'setColor'},
  'Icon': {..._structure, 'setIcon', 'setDimension', 'setColor'},
  'ElevatedButton': {..._structure, ..._unwrap, 'setText', 'setPadding', 'setColor'},
  'TextButton': {..._structure, ..._unwrap, 'setText', 'setPadding', 'setColor'},
  'OutlinedButton': {..._structure, ..._unwrap, 'setText', 'setPadding', 'setColor'},
  'FilledButton': {..._structure, ..._unwrap, 'setText', 'setPadding', 'setColor'},
  'AppBar': {..._structure, 'setColor'},
  // insertWidget: only a FAB or NavigationBar, into their slots (Phase 7 S6).
  'Scaffold': {..._structure, 'setColor', 'insertWidget'},
  'Row': {..._structure, ..._insert, 'setAlignment', 'setSpacing'},
  'Column': {..._structure, ..._insert, 'setAlignment', 'setSpacing'},
  'Stack': {..._structure, ..._insert, 'setAlignment2D', 'setClip'},
  'Wrap': {..._structure, ..._insert},
  'ListView': {..._structure, ..._insert, 'setPadding'},
  'GridView': {..._structure, 'setPadding'},
  'SingleChildScrollView': {..._structure, ..._unwrap, 'setPadding'},
  'ListTile': {..._structure, 'setPadding'},
  'CircleAvatar': {..._structure, 'setRadius', 'setColor'},
  'Card': {..._structure, ..._unwrap, 'setColor', 'setMargin'},
  'IconButton': {..._structure, 'setDimension', 'setColor'},
  'Positioned': {..._structure, ..._unwrap, 'setPosition'},
  'Divider': {..._structure, 'setDimension', 'setColor'},
  'Placeholder': {..._structure},
  'Spacer': {..._structure},
};

const _buttonColors = {
  'backgroundColor': 'backgroundColor',
  'color': 'foregroundColor',
};

/// For each widget accepting `setColor`: protocol property -> the source
/// argument it edits (buttons edit their `styleFrom(...)` call, Text its
/// `TextStyle`, Container its `color` or `BoxDecoration.color`).
const colorArguments = <String, Map<String, String>>{
  'Container': {'color': 'color'},
  'Text': {'color': 'color'},
  'Icon': {'color': 'color'},
  'ElevatedButton': _buttonColors,
  'TextButton': _buttonColors,
  'OutlinedButton': _buttonColors,
  'FilledButton': _buttonColors,
  'AppBar': {'backgroundColor': 'backgroundColor', 'color': 'foregroundColor'},
  'Scaffold': {'backgroundColor': 'backgroundColor'},
  'Divider': {'color': 'color'},
  'CircleAvatar': {'backgroundColor': 'backgroundColor'},
  'Card': {'color': 'color'},
  'IconButton': {'color': 'color'},
};

/// Where `setPadding` writes, for widgets whose padding isn't `padding:`.
const paddingArgument = {'ListTile': 'contentPadding'};

/// Where `setDimension` writes for widgets with a single size argument.
/// Width and height both write it (`Icon` and `IconButton` are square; a
/// Divider has only a height).
const singleSizeArgument = {'Icon': 'size', 'IconButton': 'iconSize'};

/// `EdgeInsetsGeometry` appears for dot shorthands (`padding: .all(12)`),
/// which resolve against the parameter type.
const edgeInsetsTypes = {
  'EdgeInsets',
  'EdgeInsetsDirectional',
  'EdgeInsetsGeometry',
};

/// Why nothing about a widget of [type] can be changed here, and what can be done instead.
String noEditsReason(FlutterType type) => type.isFlutter
    ? "Widgetloom can't change ${RegExp('^[AEIOU]').hasMatch(type.name) ? 'an' : 'a'} ${type.name} here. Select a widget inside or around it, or change it in the code."
    : '${type.name} is built from other widgets. Change it in its own code.';

/// What an operation changes, in the words of the Design panel.
String editName(String operation) => switch (operation) {
      'setPadding' => 'padding',
      'setMargin' => 'margin',
      'setDimension' || 'setSize' => 'size',
      'setColor' => 'colour',
      'setTextStyle' || 'setTextLayout' => 'text style',
      'setText' => 'text',
      'setPosition' => 'position',
      'setAlignment' || 'setAlignment2D' => 'alignment',
      'setSpacing' => 'gap',
      'setRadius' => 'corner radius',
      'setBorder' => 'border',
      'setShadow' => 'shadow',
      'setIcon' => 'icon',
      'insertWidget' || 'moveWidget' || 'reorderChild' => 'list of widgets',
      _ => 'look',
    };
