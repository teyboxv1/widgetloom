import 'errors.dart';

/// Edge values in logical pixels. For `EdgeInsetsDirectional`, [left] maps to
/// `start` and [right] maps to `end`.
class EdgeValues {
  const EdgeValues(this.left, this.top, this.right, this.bottom);

  const EdgeValues.all(double v) : this(v, v, v, v);

  final double left;
  final double top;
  final double right;
  final double bottom;

  factory EdgeValues.fromJson(Object? json) {
    if (json is num) return EdgeValues.all(json.toDouble());
    if (json is! Map) {
      throw const EngineException(
        ErrorCode.invalidOperation,
        'padding value must be a number or {left, top, right, bottom}',
      );
    }
    double read(String key) {
      final v = json[key];
      if (v is! num) {
        throw EngineException(
          ErrorCode.invalidOperation,
          'padding value is missing numeric "$key"',
        );
      }
      if (v < 0) {
        throw EngineException(
          ErrorCode.invalidOperation,
          'padding "$key" must not be negative',
        );
      }
      return v.toDouble();
    }

    return EdgeValues(read('left'), read('top'), read('right'), read('bottom'));
  }

  Map<String, Object?> toJson() =>
      {'left': left, 'top': top, 'right': right, 'bottom': bottom};

  bool get allEqual => left == top && top == right && right == bottom;
  bool get isSymmetric => left == right && top == bottom;

  @override
  bool operator ==(Object other) =>
      other is EdgeValues &&
      other.left == left &&
      other.top == top &&
      other.right == right &&
      other.bottom == bottom;

  @override
  int get hashCode => Object.hash(left, top, right, bottom);

  @override
  String toString() => 'EdgeValues($left, $top, $right, $bottom)';
}

/// Typed edit commands (docs/05-visual-operations-protocol.md).
///
/// `widgetId` is resolved to a source location by the caller (runtime
/// bridge); the engine only receives the location.
sealed class VisualOperation {
  const VisualOperation();

  String get type;

  factory VisualOperation.fromJson(Map<String, Object?> json) {
    final type = json['type'];
    switch (type) {
      case 'setPadding':
        return SetPadding(EdgeValues.fromJson(json['value']));
      case 'setDimension':
        final dimension = json['dimension'];
        final value = json['value'];
        if (dimension != 'width' && dimension != 'height') {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setDimension.dimension must be "width" or "height"',
          );
        }
        // "infinity" writes double.infinity ("Fill"); "hug" removes the argument (NaN inside the engine).
        // "expand" (added by the host, which has seen the running layout) allows wrapping in Expanded.
        if (value == 'infinity') return SetDimension(dimension as String, double.infinity, expand: json['expand'] == true);
        if (value == 'hug') return SetDimension(dimension as String, double.nan);
        if (value is! num || value < 0 || value.isNaN) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setDimension.value must be a non-negative number, "infinity" or "hug"',
          );
        }
        return SetDimension(dimension as String, value.toDouble());
      case 'setSize':
        double? size(String name) {
          final v = json[name];
          if (v == null) return null;
          if (v is! num || v < 0) {
            throw EngineException(
              ErrorCode.invalidOperation,
              'setSize.$name must be a non-negative number',
            );
          }
          return v.toDouble();
        }
        final width = size('width');
        final height = size('height');
        if (width == null && height == null) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setSize needs width, height, or both',
          );
        }
        return SetSize(width: width, height: height);
      case 'setTextLayout':
        final textAlign = json['textAlign'];
        final maxLines = json['maxLines'];
        final overflow = json['overflow'];
        if (textAlign != null && !SetTextLayout.aligns.contains(textAlign)) {
          throw EngineException(ErrorCode.invalidOperation, 'setTextLayout.textAlign must be one of ${SetTextLayout.aligns}');
        }
        if (overflow != null && !SetTextLayout.overflows.contains(overflow)) {
          throw EngineException(ErrorCode.invalidOperation, 'setTextLayout.overflow must be one of ${SetTextLayout.overflows}');
        }
        if (maxLines != null && (maxLines is! int || maxLines < 1)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setTextLayout.maxLines must be a positive whole number');
        }
        if (textAlign == null && maxLines == null && overflow == null) {
          throw const EngineException(ErrorCode.invalidOperation, 'setTextLayout needs textAlign, maxLines or overflow');
        }
        return SetTextLayout(textAlign: textAlign as String?, maxLines: maxLines as int?, overflow: overflow as String?);
      case 'setTextStyle':
        final fontSize = json['fontSize'];
        final fontWeight = json['fontWeight'];
        final lineHeight = json['lineHeight'];
        if (lineHeight != null && (lineHeight is! num || lineHeight <= 0 || !lineHeight.isFinite)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setTextStyle.lineHeight must be a positive number');
        }
        if (fontSize != null && (fontSize is! num || fontSize <= 0)) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setTextStyle.fontSize must be a positive number',
          );
        }
        if (fontWeight != null && !SetTextStyle.weights.contains(fontWeight)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'setTextStyle.fontWeight must be one of ${SetTextStyle.weights}',
          );
        }
        if (fontSize == null && fontWeight == null && lineHeight == null) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setTextStyle needs fontSize, fontWeight or lineHeight',
          );
        }
        return SetTextStyle(
          lineHeight: (lineHeight as num?)?.toDouble(),
          fontSize: (fontSize as num?)?.toDouble(),
          fontWeight: fontWeight as String?,
        );
      case 'setColor':
        final property = json['property'];
        if (!SetColor.properties.contains(property)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'setColor.property must be one of ${SetColor.properties}',
          );
        }
        final token = json['token'];
        if (token != null) {
          if (json.containsKey('value')) {
            throw const EngineException(ErrorCode.invalidOperation, 'setColor takes value or token, not both');
          }
          if (token is! String || !SetColor.tokenPattern.hasMatch(token)) {
            throw const EngineException(ErrorCode.invalidOperation, 'setColor.token must be a name like BrewColors.espresso');
          }
          return SetColor(property as String, 0, token: token);
        }
        return SetColor(property as String, SetColor.parseHex(json['value']));
      case 'setAlignment':
        final axis = json['axis'];
        final value = json['value'];
        final allowed = switch (axis) {
          'main' => SetAlignment.mainValues,
          'cross' => SetAlignment.crossValues,
          _ => throw const EngineException(
              ErrorCode.invalidOperation,
              'setAlignment.axis must be "main" or "cross"',
            ),
        };
        if (!allowed.contains(value)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'setAlignment.value for the $axis axis must be one of $allowed',
          );
        }
        return SetAlignment(axis as String, value as String);
      case 'setFlex':
        final flex = json['flex'];
        final fit = json['fit'];
        if (flex == null && fit == null) {
          throw const EngineException(ErrorCode.invalidOperation, 'setFlex needs flex, fit, or both');
        }
        if (flex != null && (flex is! int || flex < 1)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setFlex.flex must be a positive integer');
        }
        if (fit != null && fit != 'tight' && fit != 'loose') {
          throw const EngineException(ErrorCode.invalidOperation, 'setFlex.fit must be "tight" or "loose"');
        }
        return SetFlex(flex: flex as int?, fit: fit as String?);
      case 'setAlignment2D':
        final value = json['value'];
        if (!SetAlignment2D.values.contains(value)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'setAlignment2D.value must be one of ${SetAlignment2D.values}',
          );
        }
        return SetAlignment2D(value as String);
      case 'setSpacing':
        final value = json['value'];
        if (value is! num || value < 0 || !value.isFinite) {
          throw const EngineException(ErrorCode.invalidOperation, 'setSpacing.value must be a non-negative number');
        }
        return SetSpacing(value.toDouble());
      case 'setText':
        final value = json['value'];
        if (value is! String) {
          throw const EngineException(ErrorCode.invalidOperation, 'setText.value must be a string');
        }
        if (value.length > 10000) {
          throw const EngineException(ErrorCode.invalidOperation, 'setText.value is longer than 10000 characters');
        }
        return SetText(value);
      case 'setTokenValue':
        final token = json['token'];
        if (token is! String || !SetColor.tokenPattern.hasMatch(token)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setTokenValue.token must be a name like BrewColors.caramel');
        }
        return SetTokenValue(token, SetColor.parseHex(json['value']));
      case 'setIcon':
        final value = json['value'];
        if (value is! String || !RegExp(r'^[a-z_][a-zA-Z0-9_]*$').hasMatch(value)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setIcon.value must be an Icons constant name, e.g. "coffee"');
        }
        return SetIcon(value);
      case 'setRadius':
        final value = json['value'];
        if (value is Map) {
          double corner(String name) {
            final v = value[name] ?? 0;
            if (v is! num || v < 0 || !v.isFinite) {
              throw EngineException(ErrorCode.invalidOperation, 'setRadius.value.$name must be a non-negative number');
            }
            return v.toDouble();
          }
          final extra = value.keys.where((k) => !SetRadius.cornerNames.contains(k));
          if (extra.isNotEmpty) {
            throw EngineException(ErrorCode.invalidOperation, 'setRadius.value has unknown corner ${extra.first}');
          }
          return SetRadius.corners([for (final c in SetRadius.cornerNames) corner(c)]);
        }
        if (value is! num || value < 0 || !value.isFinite) {
          throw const EngineException(ErrorCode.invalidOperation, 'setRadius.value must be a non-negative number or per-corner values');
        }
        return SetRadius(value.toDouble());
      case 'setVisible':
        final visible = json['visible'];
        if (visible is! bool) throw const EngineException(ErrorCode.invalidOperation, 'setVisible.visible must be true or false');
        return SetVisible(visible);
      case 'setOpacity':
        final value = json['value'];
        if (value is! num || value < 0 || value > 1) {
          throw const EngineException(ErrorCode.invalidOperation, 'setOpacity.value must be a number from 0 to 1');
        }
        return SetOpacity(value.toDouble());
      case 'setBorder':
        final width = json['width'];
        if (width is! num || width < 0 || !width.isFinite) {
          throw const EngineException(ErrorCode.invalidOperation, 'setBorder.width must be a non-negative number (0 removes the border)');
        }
        final borderToken = _colorToken(json['colorToken'], 'setBorder.colorToken');
        return SetBorder(width.toDouble(), width == 0 || borderToken != null ? 0 : SetColor.parseHex(json['color']),
            colorToken: width == 0 ? null : borderToken);
      case 'setShadow':
        final value = json['value'];
        if (value == null) return const SetShadow(null);
        if (value is! Map) throw const EngineException(ErrorCode.invalidOperation, 'setShadow.value must be null or {color, blur, x, y, spread}');
        double n(String k, {bool signed = false}) {
          final v = value[k] ?? 0;
          if (v is! num || !v.isFinite || (!signed && v < 0)) {
            throw EngineException(ErrorCode.invalidOperation, 'setShadow.value.$k must be a${signed ? '' : ' non-negative'} number');
          }
          return v.toDouble();
        }
        final shadowToken = _colorToken(value['colorToken'], 'setShadow.value.colorToken');
        return SetShadow(ShadowValue(
          argb: shadowToken != null ? 0 : SetColor.parseHex(value['color']),
          colorToken: shadowToken,
          blur: n('blur'),
          x: n('x', signed: true),
          y: n('y', signed: true),
          spread: n('spread', signed: true),
        ));
      case 'setClip':
        final value = json['value'];
        if (!SetClip.values.contains(value)) {
          throw EngineException(ErrorCode.invalidOperation, 'setClip.value must be one of ${SetClip.values}');
        }
        return SetClip(value as String);
      case 'setMargin':
        return SetMargin(EdgeValues.fromJson(json['value']));
      case 'moveWidget':
      case 'reorderChild':
        final kind = json['type'];
        final target = json['targetIndex'];
        if (target is! int || target < 0) {
          throw EngineException(
            ErrorCode.invalidOperation,
            '$kind.targetIndex must be a non-negative integer',
          );
        }
        final childOffset = json['childOffset'];
        final childLine = json['childLine'];
        final childColumn = json['childColumn'];
        if (childOffset is! int && (childLine is! int || childColumn is! int)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            '$kind needs the child location (childOffset or '
            'childLine + childColumn)',
          );
        }
        if (kind == 'moveWidget') {
          return MoveWidget(
            targetIndex: target,
            placement: ListPlacement.fromJson(json['placement'], 'moveWidget'),
            childOffset: childOffset as int?,
            childLine: childLine as int?,
            childColumn: childColumn as int?,
          );
        }
        return ReorderChild(
          targetIndex: target,
          placement: ListPlacement.fromJson(json['placement'], 'reorderChild'),
          childOffset: childOffset as int?,
          childLine: childLine as int?,
          childColumn: childColumn as int?,
        );
      case 'setPosition':
        double? edge(String key) {
          final v = json[key];
          if (v == null) return null;
          if (v is! num || !v.isFinite) {
            throw EngineException(
              ErrorCode.invalidOperation,
              'setPosition.$key must be a number',
            );
          }
          return v.toDouble();
        }
        double? extent(String key) {
          final v = edge(key);
          if (v != null && v < 0) {
            throw EngineException(
              ErrorCode.invalidOperation,
              'setPosition.$key must be a non-negative number',
            );
          }
          return v;
        }
        final op = SetPosition(
          left: edge('left'),
          top: edge('top'),
          right: edge('right'),
          bottom: edge('bottom'),
          width: extent('width'),
          height: extent('height'),
        );
        if (op.edges.isEmpty) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'setPosition needs at least one of left, top, right, bottom, width, height',
          );
        }
        return op;
      case 'deleteWidget':
        return const DeleteWidget();
      case 'deleteWidgets':
        return DeleteWidgets(_siblings(json['siblings'], 'deleteWidgets'));
      case 'wrapWidgets':
        final wrapper = json['wrapper'];
        if (wrapper is! String || !WrapWidgets.kinds.contains(wrapper)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'wrapWidgets.wrapper must be one of ${WrapWidgets.kinds}',
          );
        }
        return WrapWidgets(_siblings(json['siblings'], 'wrapWidgets'), wrapper);
      case 'unwrapWidget':
        return const UnwrapWidget();
      case 'wrapWidget':
        final wrapper = json['wrapper'];
        if (wrapper is! String || !WrapWidget.kinds.contains(wrapper)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'wrapWidget.wrapper must be one of ${WrapWidget.kinds}',
          );
        }
        return WrapWidget(wrapper);
      case 'insertWidget':
        final template = json['template'];
        if (template == InsertWidget.component) {
          final className = json['className'];
          final libraryUri = json['libraryUri'];
          final index = json['index'];
          if (className is! String ||
              !RegExp(r'^[A-Za-z_$][\w$]*$').hasMatch(className)) {
            throw const EngineException(ErrorCode.invalidOperation,
                'insertWidget.className must be a Dart class name');
          }
          if (libraryUri is! String ||
              !(libraryUri.startsWith('package:') ||
                  libraryUri.startsWith('file:'))) {
            throw const EngineException(ErrorCode.invalidOperation,
                'insertWidget.libraryUri must be a package: or file: URI');
          }
          if (index is! int || index < 0) {
            throw const EngineException(
              ErrorCode.invalidOperation,
              'insertWidget.index must be a non-negative integer',
            );
          }
          return InsertWidget(
              template: template as String,
              index: index,
              placement: ListPlacement.fromJson(json['placement'], 'insertWidget'),
              className: className,
              libraryUri: libraryUri);
        }
        if (template is! String || !InsertWidget.kinds.contains(template)) {
          throw EngineException(
            ErrorCode.invalidOperation,
            'insertWidget.template must be one of ${InsertWidget.kinds}',
          );
        }
        final index = json['index'];
        if (index is! int || index < 0) {
          throw const EngineException(
            ErrorCode.invalidOperation,
            'insertWidget.index must be a non-negative integer',
          );
        }
        return InsertWidget(
            template: template, index: index, placement: ListPlacement.fromJson(json['placement'], 'insertWidget'));
      case 'addPreviewVariant':
        final name = json['name'];
        if (name != null && (name is! String || name.trim().isEmpty)) {
          throw const EngineException(ErrorCode.invalidOperation, 'addPreviewVariant.name must be a non-empty string');
        }
        return AddPreviewVariant(name: (name as String?)?.trim());
      case 'addPreviewToggle':
        final parameter = json['parameter'];
        if (parameter is! String || !_identifier.hasMatch(parameter)) {
          throw const EngineException(ErrorCode.invalidOperation, 'addPreviewToggle.parameter must be a parameter name');
        }
        return AddPreviewToggle(parameter);
      case 'setPreviewArgument':
        final name = json['name'];
        if (name is! String || !_identifier.hasMatch(name)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setPreviewArgument.name must be a parameter name');
        }
        return SetPreviewArgument(name, PreviewValue.fromJson(json['value']));
      case 'setPreviewOptions':
        return SetPreviewOptions.fromJson(json);
      case 'setComponentValue':
        final name = json['name'];
        if (name is! String || !_identifier.hasMatch(name)) {
          throw const EngineException(ErrorCode.invalidOperation, 'setComponentValue.name must be a parameter name');
        }
        final value = PreviewValue.fromJson(json['value']);
        if (value.kind == 'object') {
          throw const EngineException(ErrorCode.invalidOperation, 'setComponentValue.value must be a plain value');
        }
        return SetComponentValue(name, value);
      case 'linkColor':
        final token = json['token'];
        if (token is! String || !SetColor.tokenPattern.hasMatch(token)) {
          throw const EngineException(ErrorCode.invalidOperation, 'linkColor.token must be a name like BrewColors.caramel');
        }
        return LinkColor(token);
      case 'extractWidget':
        final name = json['name'];
        if (name is! String || !_className.hasMatch(name)) {
          throw const EngineException(ErrorCode.invalidOperation,
              'extractWidget.name must be a class name (UpperCamelCase, letters and digits)');
        }
        return ExtractWidget(name);
      case 'addComponentParameter':
        final argument = json['argument'];
        final name = json['name'];
        if (argument is! String || !_identifier.hasMatch(argument)) {
          throw const EngineException(ErrorCode.invalidOperation,
              'addComponentParameter.argument must be "text" or a named argument');
        }
        if (name is! String || !_fieldName.hasMatch(name) || _reserved.contains(name)) {
          throw const EngineException(ErrorCode.invalidOperation,
              'addComponentParameter.name must be a lowerCamelCase name that is not a Dart keyword');
        }
        return AddComponentParameter(argument: argument, name: name);
      default:
        throw EngineException(
          ErrorCode.invalidOperation,
          'unknown operation type "$type"',
        );
    }
  }
}

class SetPadding extends VisualOperation {
  const SetPadding(this.value);
  final EdgeValues value;
  @override
  String get type => 'setPadding';
}

class SetDimension extends VisualOperation {
  const SetDimension(this.dimension, this.value, {this.expand = false});
  final String dimension;
  final double value;

  /// Fill: the widget may be wrapped in `Expanded`, because the flex it is in
  /// has a limited size. The source alone doesn't tell.
  final bool expand;
  @override
  String get type => 'setDimension';
}

/// Width and height in one edit set, so a corner resize is one transaction.
class SetSize extends VisualOperation {
  const SetSize({this.width, this.height});
  final double? width;
  final double? height;

  /// The dimensions to write, width first.
  List<(String, double)> get dimensions =>
      [if (width != null) ('width', width!), if (height != null) ('height', height!)];

  @override
  String get type => 'setSize';
}

/// `flex:` (positive int literal) and/or `fit:` (`FlexFit.tight` / `.loose`)
/// of an Expanded or Flexible.
class SetFlex extends VisualOperation {
  const SetFlex({this.flex, this.fit});
  final int? flex;
  final String? fit;
  @override
  String get type => 'setFlex';
}

/// One of the nine `Alignment` constants, written to `alignment:` of an
/// Align, Container or Stack. An existing `AlignmentDirectional` keeps its
/// family (left = start, right = end).
class SetAlignment2D extends VisualOperation {
  const SetAlignment2D(this.value);

  static const values = [
    'topLeft', 'topCenter', 'topRight', //
    'centerLeft', 'center', 'centerRight',
    'bottomLeft', 'bottomCenter', 'bottomRight',
  ];

  /// The `AlignmentDirectional` constant for a physical [values] entry.
  static String directional(String value) => value
      .replaceAll('Left', 'Start')
      .replaceAll('Right', 'End');

  final String value;
  @override
  String get type => 'setAlignment2D';
}

/// `spacing:` of a Row or Column (Flutter 3.27+).
class SetSpacing extends VisualOperation {
  const SetSpacing(this.value);
  final double value;
  @override
  String get type => 'setSpacing';
}

/// The literal string a `Text(...)` shows.
class SetText extends VisualOperation {
  const SetText(this.value);
  final String value;
  @override
  String get type => 'setText';
}

/// The `Icons.*` glyph of an `Icon(...)`.
class SetIcon extends VisualOperation {
  const SetIcon(this.value);
  final String value;
  @override
  String get type => 'setIcon';
}

/// One corner radius for all corners: `BoxDecoration.borderRadius` of a
/// Container or DecoratedBox, or `ClipRRect.borderRadius`.
class SetRadius extends VisualOperation {
  const SetRadius(this.value) : perCorner = null;

  /// Per-corner radii in [cornerNames] order (Phase 7 S2).
  const SetRadius.corners(List<double> this.perCorner) : value = 0;

  static const cornerNames = ['topLeft', 'topRight', 'bottomRight', 'bottomLeft'];

  final double value;
  final List<double>? perCorner;

  /// One radius for every corner: [value], or the per-corner values when they are all equal.
  double? get uniform {
    final c = perCorner;
    if (c == null) return value;
    return c.every((v) => v == c.first) ? c.first : null;
  }

  @override
  String get type => 'setRadius';
}

/// Shows or hides a widget with a `Visibility(visible: ..., child: ...)`
/// wrapper: hiding wraps (or updates the wrapper), showing removes a wrapper
/// that only hides (Phase 7 S2).
class SetVisible extends VisualOperation {
  const SetVisible(this.visible);
  final bool visible;
  @override
  String get type => 'setVisible';
}

/// Sets an `Opacity(opacity: ..., child: ...)` wrapper; 1 removes a wrapper
/// that only sets opacity (Phase 7 S2).
class SetOpacity extends VisualOperation {
  const SetOpacity(this.value);
  final double value;
  @override
  String get type => 'setOpacity';
}

/// `border: Border.all(color: ..., width: ...)` of a BoxDecoration; width 0
/// removes it (Phase 7 S2).
class SetBorder extends VisualOperation {
  const SetBorder(this.width, this.argb, {this.colorToken});
  final double width;
  final int argb;

  /// A package colour token instead of [argb] (Phase 7 S3).
  final String? colorToken;
  String get colorLiteral => SetColor('color', argb, token: colorToken).literal;
  @override
  String get type => 'setBorder';
}

class ShadowValue {
  const ShadowValue({required this.argb, required this.blur, required this.x, required this.y, required this.spread, this.colorToken});
  final int argb;

  /// A package colour token instead of [argb] (Phase 7 S3).
  final String? colorToken;
  String get colorLiteral => SetColor('color', argb, token: colorToken).literal;
  final double blur;
  final double x;
  final double y;
  final double spread;
}

/// One `BoxShadow` in a BoxDecoration's `boxShadow:`; null removes it
/// (Phase 7 S2).
class SetShadow extends VisualOperation {
  const SetShadow(this.value);
  final ShadowValue? value;
  @override
  String get type => 'setShadow';
}

/// `clipBehavior:` of a Container (needs a decoration) or Stack (Phase 7 S2).
class SetClip extends VisualOperation {
  const SetClip(this.value);
  static const values = ['none', 'hardEdge', 'antiAlias'];
  final String value;
  @override
  String get type => 'setClip';
}

/// `margin:` of a Container, with the same EdgeInsets rules as padding.
class SetMargin extends VisualOperation {
  const SetMargin(this.value);
  final EdgeValues value;
  @override
  String get type => 'setMargin';
}

class SetTextStyle extends VisualOperation {
  const SetTextStyle({this.fontSize, this.fontWeight, this.lineHeight});

  static const weights = [
    'w100', 'w200', 'w300', 'w400', 'w500', 'w600', 'w700', 'w800', 'w900', //
    'normal', 'bold',
  ];

  final double? fontSize;
  final String? fontWeight;

  /// `TextStyle.height`: line height as a multiple of the font size.
  final double? lineHeight;
  @override
  String get type => 'setTextStyle';
}

/// `textAlign:`, `maxLines:` and `overflow:` of a `Text(...)`.
class SetTextLayout extends VisualOperation {
  const SetTextLayout({this.textAlign, this.maxLines, this.overflow});

  static const aligns = ['left', 'right', 'center', 'justify', 'start', 'end'];
  static const overflows = ['clip', 'fade', 'ellipsis', 'visible'];

  final String? textAlign;
  final int? maxLines;
  final String? overflow;
  @override
  String get type => 'setTextLayout';
}

/// Sets a color to an opaque or translucent `Color(0xAARRGGBB)` literal.
class SetColor extends VisualOperation {
  const SetColor(this.property, this.argb, {this.token});

  /// `Class.field` or `topLevel` (Phase 7 S3).
  static final tokenPattern = RegExp(r'^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?$');

  /// A package colour token written instead of a literal (Phase 7 S3).
  final String? token;

  static const properties = ['color', 'backgroundColor'];

  /// `color` or `backgroundColor`; each widget maps these to its own
  /// argument (see `colorArguments`).
  final String property;
  final int argb;

  @override
  String get type => 'setColor';

  /// `#RRGGBB` (opaque) or `#AARRGGBB`.
  static int parseHex(Object? value) {
    final match = value is String
        ? RegExp(r'^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$').firstMatch(value)
        : null;
    if (match == null) {
      throw const EngineException(
        ErrorCode.invalidOperation,
        'setColor.value must be "#RRGGBB" or "#AARRGGBB"',
      );
    }
    final hex = match.group(1)!;
    return int.parse(hex.length == 6 ? 'FF$hex' : hex, radix: 16);
  }

  String get literal => token ??
      'Color(0x${argb.toRadixString(16).toUpperCase().padLeft(8, '0')})';

  /// [literal] where nothing makes it const yet: `const Color(...)`, or the
  /// token as is (a token is already a constant).
  String constLiteral(String prefix) => token ?? '$prefix$literal';
}

/// Sets `mainAxisAlignment` / `crossAxisAlignment` of a Row or Column.
class SetAlignment extends VisualOperation {
  const SetAlignment(this.axis, this.value);

  static const mainValues = [
    'start', 'end', 'center', 'spaceBetween', 'spaceAround', 'spaceEvenly', //
  ];

  /// `baseline` is left out: it also needs a `textBaseline` argument.
  static const crossValues = ['start', 'end', 'center', 'stretch'];

  final String axis;
  final String value;

  @override
  String get type => 'setAlignment';
}

/// Where a widget goes in a `children: [...]` list, named by the on-screen
/// widget next to it rather than by a number: one `for` makes many children
/// (or none), so positions on screen and entries in the source differ.
///
/// [child] is an index into [children], the locations of everything the
/// parent shows, in order (null for a child without a location in this file).
/// [end] is the end of the list in the source and needs neither.
class ListPlacement {
  const ListPlacement(this.side, {this.child, this.children = const []});

  static const before = 'before';
  static const after = 'after';
  static const end = 'end';

  final String side;
  final int? child;

  /// 1-based, as in Flutter's `creationLocation`.
  final List<({int line, int column})?> children;

  static ListPlacement? fromJson(Object? json, String kind) {
    if (json == null) return null;
    Never invalid(String why) =>
        throw EngineException(ErrorCode.invalidOperation, '$kind.placement $why');
    if (json is! Map) invalid('must be an object');
    final side = json['side'];
    if (side == end) return const ListPlacement(end);
    if (side != before && side != after) invalid('.side must be before, after or end');
    final child = json['child'];
    final children = json['children'];
    if (children is! List) invalid('.children must be a list');
    if (child is! int || child < 0 || child >= children.length) invalid('.child must be an index into children');
    return ListPlacement(side as String, child: child, children: [
      for (final c in children)
        switch (c) {
          null => null,
          [final int line, final int column] => (line: line, column: column),
          _ => invalid('.children entries must be [line, column] or null'),
        },
    ]);
  }
}

/// Moves one entry of a parent's `children: [...]` list literal. The engine
/// receives the parent's location; the child is identified by its own
/// location.
class ReorderChild extends VisualOperation {
  const ReorderChild({
    required this.targetIndex,
    this.placement,
    this.childOffset,
    this.childLine,
    this.childColumn,
  });

  /// Final index among the list's source entries. Unused with a [placement].
  final int targetIndex;
  final ListPlacement? placement;
  final int? childOffset;

  /// 1-based, as in Flutter's `creationLocation`.
  final int? childLine;
  final int? childColumn;

  @override
  String get type => 'reorderChild';
}

/// Moves a widget (identified by its own location) out of its parent and into
/// the target widget at [targetIndex] (Phase 7 S1). Same file only.
class MoveWidget extends VisualOperation {
  const MoveWidget({
    required this.targetIndex,
    this.placement,
    this.childOffset,
    this.childLine,
    this.childColumn,
  });

  /// Final index among the list's source entries. Unused with a [placement].
  final int targetIndex;
  final ListPlacement? placement;
  final int? childOffset;

  /// 1-based, as in Flutter's `creationLocation`.
  final int? childLine;
  final int? childColumn;

  @override
  String get type => 'moveWidget';
}

/// Sets offsets of a `Positioned` inside a `Stack` (moving it). Offsets may
/// be negative.
class SetPosition extends VisualOperation {
  const SetPosition({this.left, this.top, this.right, this.bottom, this.width, this.height});

  final double? left;
  final double? top;
  final double? right;
  final double? bottom;

  /// Size of the Positioned. Subject to the same per-axis rule as the
  /// offsets: at most two of left/right/width and of top/bottom/height.
  final double? width;
  final double? height;

  /// Every field to write, as (argument name, value).
  List<(String, double)> get edges => [
        if (left case final v?) ('left', v),
        if (top case final v?) ('top', v),
        if (right case final v?) ('right', v),
        if (bottom case final v?) ('bottom', v),
        if (width case final v?) ('width', v),
        if (height case final v?) ('height', v),
      ];

  @override
  String get type => 'setPosition';
}

/// Removes the widget from a `children:` list, or replaces a required `child:`
/// with `SizedBox.shrink()`.
class DeleteWidget extends VisualOperation {
  const DeleteWidget();
  @override
  String get type => 'deleteWidget';
}

/// 1-based locations, as in Flutter's `creationLocation`.
List<({int line, int column})> _siblings(Object? json, String kind) => [
      if (json is List && json.isNotEmpty)
        for (final at in json)
          switch (at) {
            [final int line, final int column] => (line: line, column: column),
            _ => throw EngineException(ErrorCode.invalidOperation, '$kind.siblings entries must be [line, column]'),
          }
      else
        throw EngineException(ErrorCode.invalidOperation, '$kind.siblings must be a list of locations'),
    ];

/// An edit of the widget at the request's location and its [siblings], all
/// entries of one `children:` list, at once (UX-027).
sealed class SeveralWidgets extends VisualOperation {
  const SeveralWidgets(this.siblings);

  /// The others, without the widget at the request's location.
  final List<({int line, int column})> siblings;

  /// What each of the widgets has to allow on its own.
  VisualOperation get each;
}

/// Removes them all from their list.
class DeleteWidgets extends SeveralWidgets {
  const DeleteWidgets(super.siblings);
  @override
  String get type => 'deleteWidgets';
  @override
  VisualOperation get each => const DeleteWidget();
}

/// Puts them all into one new Row, Column or Stack, in the order they are in.
class WrapWidgets extends SeveralWidgets {
  const WrapWidgets(super.siblings, this.wrapper);

  static const kinds = ['Row', 'Column', 'Stack'];

  final String wrapper;
  @override
  String get type => 'wrapWidgets';
  @override
  VisualOperation get each => WrapWidget(wrapper);
}

/// Replaces a single-child wrapper with its `child:`.
class UnwrapWidget extends VisualOperation {
  const UnwrapWidget();
  @override
  String get type => 'unwrapWidget';
}

/// Wraps the widget in a fixed set of parents (`Padding`, `Center`, …).
class WrapWidget extends VisualOperation {
  const WrapWidget(this.wrapper);

  static const kinds = [
    'Padding', 'Center', 'Align', 'SizedBox', 'Container', //
    'Expanded', 'Flexible', 'Row', 'Column', 'Stack', 'Positioned',
    'SingleChildScrollView',
  ];

  final String wrapper;
  @override
  String get type => 'wrapWidget';
}

/// Inserts a fixed template into a parent's `children: [...]` list.
///
/// The `component` template inserts one of the project's own widget classes
/// ([className] declared in [libraryUri]) instead (Phase 7 S6).
class InsertWidget extends VisualOperation {
  const InsertWidget({
    required this.template,
    required this.index,
    this.placement,
    this.className,
    this.libraryUri,
  });

  static const component = 'component';

  static const kinds = [
    'Text', 'SizedBoxHeight', 'SizedBoxWidth', 'Divider', //
    'Icon', 'Placeholder', 'Spacer', 'Container',
    // Standard components (Phase 7 S6).
    'FilledButton', 'OutlinedButton', 'TextButton', 'TextField', 'Switch', //
    'Slider', 'Checkbox', 'Radio', 'ListTile', 'Card', 'Chip', //
    'ExpansionTile', 'TabBar', 'NavigationBar', 'FloatingActionButton',
  ];

  final String template;

  /// Index among the list's source entries. Unused with a [placement].
  final int index;
  final ListPlacement? placement;
  final String? className;
  final String? libraryUri;
  @override
  String get type => 'insertWidget';
}

String? _colorToken(Object? value, String at) {
  if (value == null) return null;
  if (value is! String || !SetColor.tokenPattern.hasMatch(value)) {
    throw EngineException(ErrorCode.invalidOperation, '$at must be a name like BrewColors.espresso');
  }
  return value;
}

/// The colour token an operation writes, if any (Phase 7 S3): the engine
/// checks it exists and adds its import.
String? tokenWrittenBy(VisualOperation op) => switch (op) {
      SetColor(:final token) => token,
      SetBorder(:final colorToken) => colorToken,
      SetShadow(:final value?) => value.colorToken,
      _ => null,
    };

/// Edits a colour token's value at its definition (Phase 7 S3). The request
/// targets the declaring file; every use of the token changes after a reload.
class SetTokenValue extends VisualOperation {
  const SetTokenValue(this.token, this.argb);
  final String token;
  final int argb;
  String get literal => SetColor('color', argb).literal;
  @override
  String get type => 'setTokenValue';
}

/// Replaces every colour of the package that is written out and has the
/// value of [token] by [token] (UX-029). The request targets any file with
/// one of them; the others come as other files.
class LinkColor extends VisualOperation {
  const LinkColor(this.token);
  final String token;
  @override
  String get type => 'linkColor';
}

/// Sets one value a screen passes to one of the project's own components.
class SetComponentValue extends VisualOperation {
  const SetComponentValue(this.name, this.value);
  final String name;
  final PreviewValue value;
  @override
  String get type => 'setComponentValue';
}

final _identifier = RegExp(r'^[A-Za-z_$][A-Za-z0-9_$]*$');

/// Operations on a `@Preview` function (Phase 7 S5). Their target is the
/// widget the preview function returns; the engine finds the function and its
/// annotation from there. They edit the previews file, never the component.
sealed class PreviewOperation extends VisualOperation {
  const PreviewOperation();
}

/// Copies the preview function right after itself, with a new function name
/// and `name:` ([name], or the old name plus " 2").
class AddPreviewVariant extends PreviewOperation {
  const AddPreviewVariant({this.name});
  final String? name;
  @override
  String get type => 'addPreviewVariant';
}

/// Writes two copies of the preview function, with the `bool` constructor
/// argument [parameter] set to `false` and to `true`.
class AddPreviewToggle extends PreviewOperation {
  const AddPreviewToggle(this.parameter);
  final String parameter;
  @override
  String get type => 'addPreviewToggle';
}

/// A literal value for a preview argument.
class PreviewValue {
  const PreviewValue(this.kind, this.value, {this.library});

  /// `string`, `number`, `bool`, `color` (`#RRGGBB`/`#AARRGGBB`), `enum`
  /// (`Type.value`), `icon` (`Icons.name`), `object` (one of the project's own
  /// constants, `drinks[2]`, declared in [library]), `null`, or `absent`
  /// (removes the argument).
  final String kind;
  final Object? value;
  final String? library;

  static const kinds = ['string', 'number', 'bool', 'color', 'enum', 'icon', 'object', 'null', 'absent'];
  static final _object = RegExp(r'^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)?(\[\d{1,4}\])?$');
  static final _hex = RegExp(r'^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$');
  static final _qualified = RegExp(r'^[A-Za-z_$][A-Za-z0-9_$]*\.[A-Za-z_$][A-Za-z0-9_$]*$');

  factory PreviewValue.fromJson(Object? json) {
    if (json is! Map || json['kind'] is! String || !kinds.contains(json['kind'])) {
      throw EngineException(ErrorCode.invalidOperation, 'preview value needs "kind", one of $kinds');
    }
    final kind = json['kind'] as String;
    final v = json['value'];
    final ok = switch (kind) {
      'string' => v is String,
      'number' => v is num && v.isFinite,
      'bool' => v is bool,
      'color' => v is String && _hex.hasMatch(v),
      'enum' || 'icon' => v is String && _qualified.hasMatch(v) && (kind != 'icon' || v.startsWith('Icons.')),
      'object' => v is String && _object.hasMatch(v) && json['library'] is String,
      _ => true,
    };
    if (!ok) {
      throw EngineException(ErrorCode.invalidOperation, 'invalid $kind value: $v');
    }
    return PreviewValue(kind, v, library: kind == 'object' ? json['library'] as String : null);
  }

  Map<String, Object?> toJson() => {'kind': kind, 'value': value, if (library != null) 'library': library};
}

/// Sets one named argument of the constructor call a preview function returns.
class SetPreviewArgument extends PreviewOperation {
  const SetPreviewArgument(this.name, this.value);
  final String name;
  final PreviewValue value;
  @override
  String get type => 'setPreviewArgument';
}

/// Cell properties on the `@Preview(...)` annotation. A field left out is not
/// changed; [clearSize] (JSON `size: null`) and friends remove the argument.
class SetPreviewOptions extends PreviewOperation {
  const SetPreviewOptions({
    this.width,
    this.height,
    this.clearSize = false,
    this.brightness,
    this.clearBrightness = false,
    this.textScaleFactor,
    this.clearTextScaleFactor = false,
    this.name,
  });

  final double? width;
  final double? height;
  final bool clearSize;

  /// `light` or `dark`.
  final String? brightness;
  final bool clearBrightness;
  final double? textScaleFactor;
  final bool clearTextScaleFactor;

  /// The cell label (`name:`). Empty is refused.
  final String? name;

  factory SetPreviewOptions.fromJson(Map<String, Object?> json) {
    double? width, height, scale;
    String? brightness, name;
    var clearSize = false, clearBrightness = false, clearScale = false;
    if (json.containsKey('size')) {
      final size = json['size'];
      if (size == null) {
        clearSize = true;
      } else {
        if (size is! Map || size['width'] is! num || size['height'] is! num) {
          throw const EngineException(ErrorCode.invalidOperation, 'setPreviewOptions.size must be {width, height} or null');
        }
        width = (size['width'] as num).toDouble();
        height = (size['height'] as num).toDouble();
        if (!(width > 0 && height > 0) || !width.isFinite || !height.isFinite) {
          throw const EngineException(ErrorCode.invalidOperation, 'preview size must be positive');
        }
      }
    }
    if (json.containsKey('brightness')) {
      final b = json['brightness'];
      if (b == null) {
        clearBrightness = true;
      } else if (b == 'light' || b == 'dark') {
        brightness = b as String;
      } else {
        throw const EngineException(ErrorCode.invalidOperation, 'setPreviewOptions.brightness must be "light", "dark" or null');
      }
    }
    if (json.containsKey('textScaleFactor')) {
      final s = json['textScaleFactor'];
      if (s == null) {
        clearScale = true;
      } else if (s is num && s > 0 && s.isFinite) {
        scale = s.toDouble();
      } else {
        throw const EngineException(ErrorCode.invalidOperation, 'setPreviewOptions.textScaleFactor must be a positive number or null');
      }
    }
    if (json.containsKey('name')) {
      final n = json['name'];
      if (n is! String || n.trim().isEmpty) {
        throw const EngineException(ErrorCode.invalidOperation, 'setPreviewOptions.name must be a non-empty string');
      }
      name = n.trim();
    }
    final op = SetPreviewOptions(
      width: width,
      height: height,
      clearSize: clearSize,
      brightness: brightness,
      clearBrightness: clearBrightness,
      textScaleFactor: scale,
      clearTextScaleFactor: clearScale,
      name: name,
    );
    if (width == null && !clearSize && brightness == null && !clearBrightness && scale == null && !clearScale && name == null) {
      throw const EngineException(ErrorCode.invalidOperation, 'setPreviewOptions needs size, brightness, textScaleFactor or name');
    }
    return op;
  }

  @override
  String get type => 'setPreviewOptions';
}

final _className = RegExp(r'^[A-Z][A-Za-z0-9]*$');
final _fieldName = RegExp(r'^[a-z][A-Za-z0-9]*$');
const _reserved = {
  'abstract', 'as', 'assert', 'async', 'await', 'base', 'break', 'case', 'catch', 'class', 'const', //
  'continue', 'covariant', 'default', 'deferred', 'do', 'dynamic', 'else', 'enum', 'export', 'extends',
  'extension', 'external', 'factory', 'false', 'final', 'finally', 'for', 'function', 'get', 'hide', 'if',
  'implements', 'import', 'in', 'interface', 'is', 'late', 'library', 'mixin', 'new', 'null', 'of', 'on',
  'operator', 'part', 'required', 'rethrow', 'return', 'sealed', 'set', 'show', 'static', 'super', 'switch',
  'sync', 'this', 'throw', 'true', 'try', 'type', 'typedef', 'var', 'void', 'when', 'while', 'with', 'yield',
  'key', 'context', 'widget', 'build', 'child', 'children',
};

/// Operations that create or change a project component (Phase 7 S7). They
/// may write more than one file: the result lists the others.
sealed class ComponentOperation extends VisualOperation {
  const ComponentOperation();
}

/// Moves the selected widget expression into a new `StatelessWidget` class
/// [name] (the analysis server's EXTRACT_WIDGET) and writes a default
/// `@Preview` for it in `<name>.previews.dart` next to the file.
class ExtractWidget extends ComponentOperation {
  const ExtractWidget(this.name);
  final String name;
  @override
  String get type => 'extractWidget';
}

/// Turns the literal [argument] of the selected widget (`text` for a Text's
/// string, else a named argument) into a constructor parameter [name] of the
/// component class around it. Every call site gets the old literal, so
/// nothing changes on screen.
class AddComponentParameter extends ComponentOperation {
  const AddComponentParameter({required this.argument, required this.name});
  final String argument;
  final String name;
  @override
  String get type => 'addComponentParameter';
}
