import 'package:analyzer/dart/analysis/results.dart';
import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/token.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:path/path.dart' as p;

import '../engine.dart' show isGeneratedFile;
import '../errors.dart';
import '../mapping/locator.dart';
import '../project_index.dart' show packageRootOf;
import '../operations.dart';
import '../transforms/edge_insets.dart';
import '../transforms/color_literals.dart';
import '../transforms/component_insert.dart' show isWidgetClass;
import '../transforms/components.dart';
import '../transforms/edit_context.dart';
import '../transforms/flex_fill.dart' show fillable, flexPlaceOf;
import '../transforms/flutter_types.dart';
import '../transforms/spacers.dart';
import '../transforms/structure.dart' show NamedChildRole, hasMaterialImport, roleOf;
import '../transforms/corner_radius.dart';
import '../transforms/icon_glyph.dart';
import '../transforms/previews.dart' show describeArguments;
import '../transforms/list_entries.dart' show childLists;
import '../transforms/text_content.dart';
import '../transforms/tokens.dart';
import 'value_origin.dart';

/// Where to look. Same location rules as [TransformRequest], and no operation:
/// inspection never edits.
class InspectRequest {
  InspectRequest({
    required this.file,
    this.offset,
    this.line,
    this.column,
    this.expectedSha256,
    this.workspaceRoot,
    this.content,
  });

  final String file;
  final int? offset;
  final int? line;
  final int? column;
  final String? expectedSha256;
  final String? workspaceRoot;
  final String? content;

  factory InspectRequest.fromJson(Map<String, Object?> json) {
    if (json['file'] is! String) {
      throw const EngineException(ErrorCode.invalidRequest, 'request needs "file"');
    }
    return InspectRequest(
      file: json['file'] as String,
      offset: json['offset'] as int?,
      line: json['line'] as int?,
      column: json['column'] as int?,
      expectedSha256: json['expectedSha256'] as String?,
      workspaceRoot: json['workspaceRoot'] as String?,
      content: json['content'] as String?,
    );
  }
}

/// One constructor argument, classified from the AST.
class SourceProperty {
  SourceProperty({
    required this.name,
    required this.state,
    required this.present,
    this.text,
    this.number,
    this.enumValue,
    this.edges,
    this.directional,
    this.editableBy,
    this.reason,
    this.values,
    this.token,
    this.color,
    this.origin,
  });

  final String name;

  /// `literal`, `absent`, `default`, `expression`, `variable`, `theme`,
  /// `unresolved`, or `unsupported`.
  final String state;
  final bool present;
  final String? text;
  final double? number;
  final String? enumValue;
  final EdgeValues? edges;
  final bool? directional;

  /// The existing typed operation that may edit this property, when the
  /// state is one that operation accepts.
  final String? editableBy;
  final String? reason;

  /// Values with several parts (Phase 7 S2): per-corner radii, a border's
  /// width and colour, a shadow's colour, blur and offset.
  final Map<String, Object>? values;

  /// A named colour (Phase 7 S3): a package token (`name`, `value`, `file`,
  /// `line`, `valueText`, `library`) or a theme name (`name` and `theme: true`).
  final Map<String, Object?>? token;

  /// `#AARRGGBB` of a colour written as a literal or a palette constant.
  final String? color;

  /// Where the value is declared, for text that is read from the user's own code.
  final ValueOrigin? origin;

  SourceProperty withToken(Map<String, Object?> t, {String? editableBy}) => SourceProperty(
        name: name,
        state: state,
        present: present,
        text: text,
        number: number,
        enumValue: enumValue,
        edges: edges,
        directional: directional,
        editableBy: editableBy ?? this.editableBy,
        reason: reason,
        values: values,
        token: t,
        color: color,
        origin: origin,
      );

  Map<String, Object?> toJson() => {
        'name': name,
        'state': state,
        'present': present,
        if (text != null) 'text': text,
        if (number != null) 'number': number,
        if (enumValue != null) 'enumValue': enumValue,
        if (edges != null) 'edges': edges!.toJson(),
        if (directional != null) 'directional': directional,
        if (editableBy != null) 'editableBy': editableBy,
        if (reason != null) 'reason': reason,
        if (values != null) 'values': values,
        if (token != null) 'token': token,
        if (color != null) 'color': color,
        if (origin != null) 'origin': origin!.toJson(),
      };
}

class UnavailableOperation {
  UnavailableOperation(this.operation, this.reason);

  final String operation;
  final String reason;

  Map<String, Object?> toJson() => {'operation': operation, 'reason': reason};
}

class InspectTarget {
  InspectTarget({
    required this.widgetType,
    required this.libraryUri,
    required this.offset,
    required this.end,
    required this.line,
    required this.column,
    required this.constContext,
    this.namedConstructor,
  });

  final String widgetType;
  final String libraryUri;
  final String? namedConstructor;
  final int offset;
  final int end;
  final int line;
  final int column;
  final bool constContext;

  Map<String, Object?> toJson() => {
        'widgetType': widgetType,
        'libraryUri': libraryUri,
        if (namedConstructor != null) 'namedConstructor': namedConstructor,
        'offset': offset,
        'end': end,
        'line': line,
        'column': column,
        'constContext': constContext,
      };
}

class InspectResult {
  InspectResult.resolved({
    required this.file,
    required this.sourceSha256,
    required this.target,
    required this.operations,
    required this.unavailable,
    required this.properties,
    required this.elapsedMs,
    this.reason,
    this.status = 'resolved',
    this.materialImport,
    this.component,
    this.childLists,
    this.flex,
    this.spacers,
    this.arguments,
  })  : ok = true,
        error = null;

  InspectResult.failure(this.file, EngineException exception, {this.elapsedMs = 0, this.sourceSha256})
      : ok = false,
        status = statusFor(exception.code),
        target = null,
        operations = const [],
        unavailable = const [],
        properties = const [],
        reason = null,
        materialImport = null,
        component = null,
        childLists = null,
        flex = null,
        spacers = null,
        arguments = null,
        error = exception;

  /// The component class the widget is built in (Phase 7 S7): its name, kind
  /// and the literals "Add parameter" can turn into constructor parameters.
  final Map<String, Object?>? component;

  /// Every `children:` list of the file, not only the widget's: what can go
  /// where in them is known before an edit is confirmed. See [childLists] in
  /// transforms/list_entries.dart.
  final List<Map<String, Object?>>? childLists;

  /// For a widget with a Fill mode: the flex it is written in, see
  /// `FlexPlace` in transforms/flex_fill.dart.
  final Map<String, Object?>? flex;

  /// For a Row or Column with empty SizedBoxes between its widgets: see
  /// `Spacers` in transforms/spacers.dart.
  final Map<String, Object?>? spacers;

  /// For one of the project's own components: what its constructor takes and
  /// what this call passes, as [describeArguments] says it.
  final List<Map<String, Object?>>? arguments;

  final bool ok;
  final String file;
  final String status;
  final String? sourceSha256;
  final InspectTarget? target;
  final List<String> operations;
  final List<UnavailableOperation> unavailable;
  final List<SourceProperty> properties;
  final String? reason;
  /// Whether the file imports package:flutter/material.dart (palette inserts need it).
  final bool? materialImport;
  final EngineException? error;
  final int elapsedMs;

  Map<String, Object?> toJson() => ok
      ? {
          'ok': true,
          'file': file,
          'sourceSha256': sourceSha256,
          'elapsedMs': elapsedMs,
          'status': status,
          'target': target!.toJson(),
          'operations': operations,
          'unavailable': [for (final u in unavailable) u.toJson()],
          'properties': [for (final p in properties) p.toJson()],
          if (reason != null) 'reason': reason,
          if (materialImport != null) 'materialImport': materialImport,
          if (component != null) 'component': component,
          if (childLists != null) 'childLists': childLists,
          if (flex != null) 'flex': flex,
          if (spacers != null) 'spacers': spacers,
          if (arguments != null) 'arguments': arguments,
        }
      : {
          'ok': false,
          'file': file,
          'status': status,
          'elapsedMs': elapsedMs,
          if (sourceSha256 != null) 'sourceSha256': sourceSha256,
          'error': error!.toJson(),
        };
}

String statusFor(String code) {
  switch (code) {
    case ErrorCode.fileNotFound:
      return 'notFound';
    case ErrorCode.outsideWorkspace:
      return 'outside';
    case ErrorCode.generatedFile:
      return 'generated';
    case ErrorCode.staleSource:
      return 'stale';
    case ErrorCode.noWidgetAtLocation:
      return 'noWidget';
    case ErrorCode.syntaxErrorAtTarget:
      return 'syntax';
    case ErrorCode.unresolvedWidget:
      return 'unresolved';
    default:
      return 'unresolved';
  }
}

/// Constructor defaults the engine already treats as known (an edit to the
/// same value is a no-op). Nothing else is reported as a default.
const knownDefaults = {
  'mainAxisAlignment': ('start', 'MainAxisAlignment.start'),
  'crossAxisAlignment': ('center', 'CrossAxisAlignment.center'),
};

/// Classifies the widget at [offset]. Does not write.
InspectResult inspectResolved({
  required String path,
  required String content,
  required String sha,
  required ResolvedUnitResult resolved,
  required int offset,
  required int elapsedMs,
}) {
  _inspectedRoot = packageRootOf(path);
  _seenTokens.clear();
  final located = WidgetLocator.run(resolved.unit, offset);
  final widget = located.creation;
  if (widget == null) {
    if (located.unresolvedInvocation case final call?) {
      return InspectResult.failure(
        path,
        EngineException(ErrorCode.unresolvedWidget,
            'Dart does not know `${call.methodName.name}`. Check the imports at the top of the file, or run `flutter pub get`.'),
        elapsedMs: elapsedMs,
        sourceSha256: sha,
      );
    }
    return InspectResult.failure(
      path,
      const EngineException(ErrorCode.noWidgetAtLocation, 'The code moved since the app last reloaded, so this widget was not found. Press Refresh, then select it again.'),
      elapsedMs: elapsedMs,
      sourceSha256: sha,
    );
  }

  final type = FlutterType.ofExpression(widget);
  if (type == null) {
    return InspectResult.failure(
      path,
      const EngineException(ErrorCode.unresolvedWidget, 'Dart does not know this widget. Check the imports at the top of the file, or run `flutter pub get`.'),
      elapsedMs: elapsedMs,
      sourceSha256: sha,
    );
  }

  final syntaxErrors = parseString(content: content, path: path, throwIfDiagnostics: false).errors;
  if (syntaxErrors.any((d) => d.offset >= widget.offset && d.offset <= widget.end)) {
    return InspectResult.failure(
      path,
      EngineException(ErrorCode.syntaxErrorAtTarget, 'The code of this ${type.name} has a typing error. Fix it in the editor, then try again.'),
      elapsedMs: elapsedMs,
      sourceSha256: sha,
    );
  }

  final loc = resolved.lineInfo.getLocation(widget.offset);
  final named = widget.constructorName.name?.name;
  final target = InspectTarget(
    widgetType: type.name,
    libraryUri: type.libraryUri,
    namedConstructor: named,
    offset: widget.offset,
    end: widget.end,
    line: loc.lineNumber,
    column: loc.columnNumber,
    constContext: widget.isConst || widget.inConstantContext,
  );

  if (!type.isFlutter || !supportedWidgets.containsKey(type.name)) {
    final reason = noEditsReason(type);
    return InspectResult.resolved(
      file: path,
      sourceSha256: sha,
      target: target,
      operations: const [],
      unavailable: [UnavailableOperation('*', reason)],
      properties: const [],
      elapsedMs: elapsedMs,
      status: 'unsupported',
      reason: reason,
      component: describeComponent(widget, resolved.unit, EditContext(content)),
      childLists: childLists(resolved.unit, EditContext(content)),
      arguments: isProjectComponent(widget, path) ? describeArguments(widget, EditContext(content), positional: true) : null,
    );
  }

  final ctx = EditContext(content);
  final blocked = _blockedOperations(type.name, named, widget);
  final allowed = [...supportedWidgets[type.name]!]..sort();
  final blockedNames = {for (final b in blocked) b.operation};
  return InspectResult.resolved(
    file: path,
    sourceSha256: sha,
    target: target,
    operations: [for (final op in allowed) if (!blockedNames.contains(op)) op],
    unavailable: blocked,
    properties: _withTokens(
      [
        ..._properties(widget, type.name, named, ctx, blockedNames),
        ..._appearanceProperties(widget, type.name, ctx, blockedNames),
      ],
      type.name,
      blockedNames,
    ),
    elapsedMs: elapsedMs,
    materialImport: hasMaterialImport(resolved.unit),
    component: describeComponent(widget, resolved.unit, ctx),
    childLists: childLists(resolved.unit, ctx),
    spacers: type.name == 'Row' || type.name == 'Column' ? spacersOf(widget, type.name, ctx)?.toJson() : null,
    flex: fillable.contains(type.name) ? flexPlaceOf(widget)?.toJson() : null,
  );
}

/// Whether [widget], written in [path], makes one of the package's own widgets.
bool isProjectComponent(InstanceCreationExpression widget, String path) {
  final cls = widget.constructorName.element?.enclosingElement;
  final root = packageRootOf(path);
  return cls != null && root != null && isWidgetClass(cls) && p.isWithin(root, cls.library.firstFragment.source.fullName);
}

List<UnavailableOperation> _blockedOperations(String name, String? named, InstanceCreationExpression widget) {
  final out = <UnavailableOperation>[];
  if (named != null) {
    final reason = 'This $name is made in a special way (`$name.$named`). Change it in the code.';
    for (final op in supportedWidgets[name]!) {
      final blocked = op == 'setDimension' ||
          op == 'setSize' ||
          op == 'setPosition' ||
          op == 'setTextStyle' ||
          (op == 'setText' && !buttonTypes.contains(name)) ||
          op == 'setTextLayout' ||
          (name == 'Text' && op == 'setColor');
      if (blocked) out.add(UnavailableOperation(op, reason));
    }
  }
  if (buttonTypes.contains(name) &&
      (widget.isConst || widget.inConstantContext) &&
      findNamedArgument(widget.argumentList, 'style') == null) {
    const reason = 'This button is marked `const`, so it can\'t get its own style. Remove the `const` in the code first.';
    for (final op in const ['setPadding', 'setColor']) {
      if (supportedWidgets[name]!.contains(op)) out.add(UnavailableOperation(op, reason));
    }
  }
  return out;
}

List<SourceProperty> _properties(
  InstanceCreationExpression widget,
  String name,
  String? named,
  EditContext ctx,
  Set<String> blocked,
) {
  SourceProperty arg(String prop, String? op, Expression? expression, {String? absentReason}) {
    if (blocked.contains(op)) {
      return SourceProperty(
        name: prop,
        state: 'unsupported',
        present: expression != null,
        text: expression == null ? null : ctx.textOf(expression),
        reason: 'This widget is made in a special way. Change it in the code.',
      );
    }
    if (expression == null) {
      final known = knownDefaults[prop];
      if (known != null && op != null) {
        return SourceProperty(
          name: prop,
          state: 'default',
          present: false,
          text: known.$2,
          enumValue: known.$1,
          editableBy: op,
          reason: 'Not set. Flutter uses ${known.$1}.',
        );
      }
      return SourceProperty(
        name: prop,
        state: 'absent',
        present: false,
        editableBy: op,
        reason: absentReason ?? 'Not set. Type a value to add it.',
      );
    }
    final classified = _classify(expression, ctx);
    final editable = op != null && (classified.state == 'literal');
    return SourceProperty(
      name: prop,
      state: classified.state,
      present: true,
      text: ctx.textOf(expression),
      number: classified.number,
      enumValue: classified.enumValue,
      edges: classified.edges,
      directional: classified.directional,
      editableBy: editable ? op : null,
      reason: classified.reason,
        color: classified.color,
    );
  }

  Expression? namedArg(ArgumentList list, String prop) => findNamedArgument(list, prop)?.argumentExpression;

  switch (name) {
    case 'Padding':
      return [arg('padding', 'setPadding', namedArg(widget.argumentList, 'padding'))];
    case 'Container':
      return [
        arg('padding', 'setPadding', namedArg(widget.argumentList, 'padding')),
        arg('width', 'setDimension', namedArg(widget.argumentList, 'width')),
        arg('height', 'setDimension', namedArg(widget.argumentList, 'height')),
        arg('margin', 'setMargin', namedArg(widget.argumentList, 'margin')),
        arg('alignment', 'setAlignment2D', namedArg(widget.argumentList, 'alignment'),
            absentReason: 'Not set. Setting it makes the Container fill the space it is given.'),
        _containerColor(widget, ctx, blocked),
        _radius(widget, name, ctx, blocked),
      ];
    case 'ListView' || 'GridView' || 'SingleChildScrollView':
      return [arg('padding', 'setPadding', namedArg(widget.argumentList, 'padding'), absentReason: 'Not set. Type a value to add it.')];
    case 'ListTile':
      // Shown as padding; it writes contentPadding.
      return [arg('padding', 'setPadding', namedArg(widget.argumentList, 'contentPadding'), absentReason: 'Not set. The app theme decides (usually 16 left and right).')];
    case 'Divider':
      return [
        arg('height', 'setDimension', namedArg(widget.argumentList, 'height'), absentReason: 'Not set. The app theme decides (usually 16).'),
        arg('color', 'setColor', namedArg(widget.argumentList, 'color')),
      ];
    case 'CircleAvatar':
      return [
        arg('radius', 'setRadius', namedArg(widget.argumentList, 'radius'), absentReason: 'Not set. Flutter uses 20.'),
        arg('backgroundColor', 'setColor', namedArg(widget.argumentList, 'backgroundColor')),
      ];
    case 'Card':
      return [
        arg('color', 'setColor', namedArg(widget.argumentList, 'color')),
        arg('margin', 'setMargin', namedArg(widget.argumentList, 'margin'), absentReason: 'Not set. The app theme decides (usually 4 on every side).'),
      ];
    case 'IconButton':
      return [
        arg('size', 'setDimension', namedArg(widget.argumentList, 'iconSize'), absentReason: 'Not set. The app theme decides (usually 24).'),
        arg('color', 'setColor', namedArg(widget.argumentList, 'color')),
      ];
    case 'DecoratedBox' || 'ClipRRect':
      return [_radius(widget, name, ctx, blocked)];
    case 'SizedBox':
      return [
        arg('width', blocked.contains('setDimension') ? null : 'setDimension', namedArg(widget.argumentList, 'width')),
        arg('height', blocked.contains('setDimension') ? null : 'setDimension', namedArg(widget.argumentList, 'height')),
      ];
    case 'Text':
      return _textProperties(widget, ctx, blocked);
    case 'Icon':
      final glyph = iconGlyphArgument(widget);
      final refusal = iconGlyphRefusal(glyph, ctx);
      return [
        if (refusal == null)
          SourceProperty(
            name: 'icon',
            state: 'literal',
            present: true,
            text: ctx.textOf(glyph!),
            enumValue: (glyph as PrefixedIdentifier).identifier.name,
            editableBy: 'setIcon',
            reason: 'An icon from Flutter\'s Icons list.',
          )
        else
          SourceProperty(
            name: 'icon',
            state: glyph is SimpleIdentifier || glyph is PrefixedIdentifier || glyph is PropertyAccess ? 'variable' : 'expression',
            present: glyph != null,
            text: glyph == null ? null : ctx.textOf(glyph),
            reason: refusal,
          ),
        arg('size', 'setDimension', namedArg(widget.argumentList, 'size'),
            absentReason: 'Not set. The app theme decides (usually 24).'),
        arg('color', 'setColor', namedArg(widget.argumentList, 'color')),
      ];
    case 'ElevatedButton' || 'TextButton' || 'OutlinedButton' || 'FilledButton':
      return _buttonProperties(widget, ctx, blocked);
    case 'AppBar':
      return [
        arg('backgroundColor', 'setColor', namedArg(widget.argumentList, 'backgroundColor')),
        arg('foregroundColor', 'setColor', namedArg(widget.argumentList, 'foregroundColor')),
      ];
    case 'Scaffold':
      return [arg('backgroundColor', 'setColor', namedArg(widget.argumentList, 'backgroundColor'))];
    case 'Row' || 'Column':
      final hasSpacing = widget.constructorName.element?.formalParameters.any((p) => p.name == 'spacing') ?? false;
      return [
        arg('mainAxisAlignment', 'setAlignment', namedArg(widget.argumentList, 'mainAxisAlignment')),
        arg('crossAxisAlignment', 'setAlignment', namedArg(widget.argumentList, 'crossAxisAlignment')),
        if (hasSpacing)
          arg('spacing', 'setSpacing', namedArg(widget.argumentList, 'spacing'), absentReason: 'Not set. Flutter uses 0.')
        else
          SourceProperty(
            name: 'spacing',
            state: 'unsupported',
            present: false,
            reason: "Your Flutter version has no gap for a $name. Update to Flutter 3.27 or newer, or insert a SizedBox between the widgets.",
          ),
      ];
    case 'Positioned':
      return [
        for (final side in const ['left', 'top', 'right', 'bottom'])
          arg(side, blocked.contains('setPosition') ? null : 'setPosition', namedArg(widget.argumentList, side),
              absentReason: 'Not set. A third value for the same direction would clash, so it is not offered. Add it in the code.'),
        for (final side in const ['width', 'height'])
          arg(side, blocked.contains('setPosition') ? null : 'setPosition', namedArg(widget.argumentList, side),
              absentReason: 'Not set. Dragging a handle adds it where that is possible.'),
      ];
    case 'Align':
      return [
        arg('alignment', 'setAlignment2D', namedArg(widget.argumentList, 'alignment'),
            absentReason: 'Not set. Flutter uses center.'),
      ];
    case 'Stack':
      return [
        arg('alignment', 'setAlignment2D', namedArg(widget.argumentList, 'alignment'),
            absentReason: 'Not set. Flutter uses the top corner where text starts.'),
      ];
    case 'Expanded':
      return [
        arg('flex', 'setFlex', namedArg(widget.argumentList, 'flex'),
            absentReason: 'Not set. Flutter uses 1.'),
      ];
    case 'Flexible':
      return [
        arg('flex', 'setFlex', namedArg(widget.argumentList, 'flex'),
            absentReason: 'Not set. Flutter uses 1.'),
        arg('fit', 'setFlex', namedArg(widget.argumentList, 'fit'),
            absentReason: 'Not set. Flutter uses loose.'),
      ];
    default:
      return const [];
  }
}

SourceProperty _radius(InstanceCreationExpression widget, String name, EditContext ctx, Set<String> blocked) {
  final op = blocked.contains('setRadius') ? null : 'setRadius';
  switch (radiusSpot(widget, name, ctx)) {
    case RadiusRefused(:final reason, :final text):
      return SourceProperty(name: 'radius', state: 'expression', present: text != null, text: text, reason: reason);
    case NoDecoration(:final color):
      return SourceProperty(
        name: 'radius',
        state: 'absent',
        present: false,
        editableBy: op,
        reason: color == null
            ? 'Not set: square corners. Type a value to round them.'
            : 'Not set: square corners. Type a value to round them.',
      );
    case RadiusArgument(:final expression):
      if (expression == null) {
        return SourceProperty(name: 'radius', state: 'absent', present: false, editableBy: op, reason: 'Not set: square corners. Type a value to round them.');
      }
      final read = radiusNumber(expression, ctx);
      if (read.reason != null) {
        final corners = cornerValues(expression, ctx);
        if (corners != null) {
          return SourceProperty(
            name: 'radius',
            state: 'literal',
            present: true,
            text: ctx.textOf(expression),
            number: corners.every((c) => c == corners.first) ? corners.first : null,
            editableBy: op,
            values: {for (var i = 0; i < 4; i++) SetRadius.cornerNames[i]: corners[i]},
            reason: 'Corners set separately.',
          );
        }
        return SourceProperty(name: 'radius', state: 'expression', present: true, text: ctx.textOf(expression), reason: read.reason);
      }
      final number = read.number;
      return SourceProperty(
        name: 'radius',
        state: 'literal',
        present: true,
        text: ctx.textOf(expression),
        number: number == null ? 0 : _tryNumber(number),
        editableBy: op,
        reason: 'One radius for all corners.',
      );
  }
}

SourceProperty _containerColor(InstanceCreationExpression widget, EditContext ctx, Set<String> blocked) {
  final decoration = findNamedArgument(widget.argumentList, 'decoration');
  if (decoration == null) {
    final color = findNamedArgument(widget.argumentList, 'color')?.argumentExpression;
    if (color == null) {
      return SourceProperty(
        name: 'color',
        state: 'absent',
        present: false,
        editableBy: blocked.contains('setColor') ? null : 'setColor',
        reason: 'Not set. Pick a colour to add it.',
      );
    }
    final classified = _classify(color, ctx);
    return SourceProperty(
      name: 'color',
      state: classified.state,
      present: true,
      text: ctx.textOf(color),
      editableBy: classified.state == 'literal' && !blocked.contains('setColor') ? 'setColor' : null,
      reason: classified.reason,
        color: classified.color,
    );
  }
  final d = decoration.argumentExpression;
  if (d is InstanceCreationExpression &&
      d.constructorName.name == null &&
      FlutterType.expressionIs(d, {'BoxDecoration'})) {
    final color = findNamedArgument(d.argumentList, 'color')?.argumentExpression;
    final classified = color == null
        ? null
        : _classify(color, ctx);
    if (color == null) {
      return SourceProperty(
        name: 'color',
        state: 'absent',
        present: false,
        editableBy: blocked.contains('setColor') ? null : 'setColor',
        reason: 'Not set. Pick a colour to add it.',
      );
    }
    return SourceProperty(
      name: 'color',
      state: classified!.state,
      present: true,
      text: ctx.textOf(color),
      number: classified.number,
      editableBy: classified.state == 'literal' && !blocked.contains('setColor') ? 'setColor' : null,
      reason: classified.reason,
        color: classified.color,
    );
  }
  final classified = _classify(d, ctx);
  return SourceProperty(
    name: 'color',
    state: classified.state == 'literal' ? 'unsupported' : classified.state,
    present: true,
    text: ctx.textOf(d),
    reason: classified.reason ?? 'The look of this box comes from another part of the code. Change it there.',
  );
}

/// The words of a Text, or of the Text that is a button's label: [data], or why they can't be typed over.
SourceProperty _wordsProperty(Expression? data, String? refusal, EditContext ctx) => refusal == null
    ? SourceProperty(
        name: 'text',
        state: 'literal',
        present: true,
        text: (data! as SimpleStringLiteral).value,
        editableBy: 'setText',
        reason: 'Written in the code.',
      )
    : SourceProperty(
        name: 'text',
        state: data is SimpleIdentifier || data is PrefixedIdentifier || data is PropertyAccess ? 'variable' : 'expression',
        present: data != null,
        text: data == null ? null : ctx.textOf(data),
        reason: refusal,
        origin: _inspectedRoot == null ? null : valueOriginOf(data, _inspectedRoot!, isGeneratedFile),
      );

List<SourceProperty> _textProperties(InstanceCreationExpression widget, EditContext ctx, Set<String> blocked) {
  final style = findNamedArgument(widget.argumentList, 'style')?.argumentExpression;
  ArgumentList? args;
  if (style is InstanceCreationExpression &&
      style.constructorName.name == null &&
      FlutterType.expressionIs(style, {'TextStyle'})) {
    args = style.argumentList;
  }
  SourceProperty field(String prop, String op) {
    if (blocked.contains(op)) {
      return SourceProperty(
        name: prop,
        state: 'unsupported',
        present: style != null,
        text: style == null ? null : ctx.textOf(style),
        reason: 'This widget is made in a special way. Change it in the code.',
      );
    }
    if (style == null) {
      return SourceProperty(
        name: prop,
        state: 'absent',
        present: false,
        editableBy: op,
        reason: 'Not set. The app theme decides. Type a value to change it here.',
      );
    }
    if (args == null) {
      final classified = _classify(style, ctx);
      return SourceProperty(
        name: prop,
        state: classified.state,
        present: true,
        text: ctx.textOf(style),
        reason: classified.reason ?? 'The style of this Text comes from another part of the code. Change it there.',
      );
    }
    final expression = findNamedArgument(args, prop)?.argumentExpression;
    if (expression == null) {
      return SourceProperty(
        name: prop,
        state: 'absent',
        present: false,
        editableBy: op,
        reason: 'Not set. The app theme decides. Type a value to change it here.',
      );
    }
    final classified = _classify(expression, ctx);
    return SourceProperty(
      name: prop,
      state: classified.state,
      present: true,
      text: ctx.textOf(expression),
      number: classified.number,
      enumValue: classified.enumValue,
      editableBy: classified.state == 'literal' ? op : null,
      reason: classified.reason,
        color: classified.color,
    );
  }

  final content = blocked.contains('setText')
      ? SourceProperty(
          name: 'text',
          state: 'unsupported',
          present: textDataArgument(widget) != null,
          text: textDataArgument(widget) == null ? null : ctx.textOf(textDataArgument(widget)!),
          reason: 'This widget is made in a special way. Change it in the code.',
        )
      : _wordsProperty(textDataArgument(widget), textLiteralRefusal(textDataArgument(widget), ctx), ctx);
  SourceProperty layout(String prop) {
    final e = findNamedArgument(widget.argumentList, prop)?.argumentExpression;
    if (blocked.contains('setTextLayout')) {
      return SourceProperty(name: prop, state: 'unsupported', present: e != null, text: e == null ? null : ctx.textOf(e), reason: 'This widget is made in a special way. Change it in the code.');
    }
    if (e == null) {
      return SourceProperty(name: prop, state: 'absent', present: false, editableBy: 'setTextLayout', reason: 'Not set. Pick a value to add it.');
    }
    final c = _classify(e, ctx);
    return SourceProperty(
      name: prop,
      state: c.state,
      present: true,
      text: ctx.textOf(e),
      number: c.number,
      enumValue: c.enumValue,
      editableBy: c.state == 'literal' ? 'setTextLayout' : null,
      reason: c.reason,
    );
  }

  return [
    content,
    field('fontSize', 'setTextStyle'),
    field('fontWeight', 'setTextStyle'),
    field('height', 'setTextStyle'),
    layout('textAlign'),
    layout('maxLines'),
    layout('overflow'),
    field('color', 'setColor'),
  ];
}

List<SourceProperty> _buttonProperties(InstanceCreationExpression widget, EditContext ctx, Set<String> blocked) {
  final style = findNamedArgument(widget.argumentList, 'style')?.argumentExpression;
  ArgumentList? args;
  if (style is MethodInvocation && style.methodName.name == 'styleFrom' && FlutterType.expressionIs(style, {'ButtonStyle'})) {
    args = style.argumentList;
  }
  SourceProperty field(String prop, String op) {
    if (blocked.contains(op)) {
      return SourceProperty(
        name: prop,
        state: 'unsupported',
        present: false,
        reason: 'This button is marked `const`, so it can\'t get its own style. Remove the `const` in the code first.',
      );
    }
    if (style == null) {
      return SourceProperty(
        name: prop,
        state: 'absent',
        present: false,
        editableBy: op,
        reason: 'Not set. The app theme decides. Set it to change it here.',
      );
    }
    if (args == null) {
      final classified = _classify(style, ctx);
      return SourceProperty(
        name: prop,
        state: classified.state,
        present: true,
        text: ctx.textOf(style),
        reason: classified.reason ?? 'The style of this button comes from another part of the code. Change it there.',
      );
    }
    final expression = findNamedArgument(args, prop)?.argumentExpression;
    if (expression == null) {
      return SourceProperty(
        name: prop,
        state: 'absent',
        present: false,
        editableBy: op,
        reason: 'Not set. The app theme decides. Set it to change it here.',
      );
    }
    final classified = _classify(expression, ctx);
    return SourceProperty(
      name: prop,
      state: classified.state,
      present: true,
      text: ctx.textOf(expression),
      number: classified.number,
      edges: classified.edges,
      directional: classified.directional,
      editableBy: classified.state == 'literal' ? op : null,
      reason: classified.reason,
        color: classified.color,
    );
  }

  final label = buttonLabel(widget, widget.constructorName.type.name.lexeme, ctx);
  return [
    _wordsProperty(label.from, label.refusal ?? textLiteralRefusal(label.from, ctx), ctx),
    field('padding', 'setPadding'),
    field('backgroundColor', 'setColor'),
    field('foregroundColor', 'setColor'),
  ];
}

class _Classified {
  _Classified(this.state, {this.number, this.enumValue, this.edges, this.directional, this.reason, this.color});

  final String state;
  final double? number;
  final String? enumValue;
  final EdgeValues? edges;
  final bool? directional;
  final String? reason;
  final String? color;
}

_Classified _classify(Expression e, EditContext ctx) {
  if (e is NullLiteral) {
    return _Classified('unsupported', reason: 'Set to `null` in the code. Change it there.');
  }
  if (_referencesTheme(e)) {
    final text = ctx.textOf(e);
    final name = RegExp(r'\b(colorScheme|textTheme)\.(\w+)').firstMatch(text);
    if (name != null) {
      _seenTokens[text] = {'name': '${name.group(1)}.${name.group(2)}', 'theme': true};
      return _Classified('theme', reason: 'Comes from the app theme (${name.group(1)}.${name.group(2)}). Change it in the theme.');
    }
    return _Classified('theme', reason: 'Follows the app theme or the screen size. Change it in the code.');
  }
  if (isDoubleInfinity(e)) {
    return _Classified('literal', enumValue: 'infinity', reason: 'Fills the space there is.');
  }
  final number = _tryNumber(e);
  if (number != null) {
    return _Classified('literal', number: number, reason: 'A number in the code.');
  }
  final type = FlutterType.ofExpression(e);
  if (type != null && type.isFlutter && edgeInsetsTypes.contains(type.name) && _looksLikeInsetsLiteral(e)) {
    try {
      final lit = EdgeInsetsLiteral.parse(e, ctx);
      final values = lit.currentValues(ctx);
      final logical = lit.directional ? 'start and end' : 'left and right';
      return _Classified(
        'literal',
        edges: values,
        directional: lit.directional,
        reason: 'Spacing in the code, by $logical.',
      );
    } on EngineException catch (err) {
      return _Classified(err.code == ErrorCode.themeDerivedValue ? 'theme' : 'expression', reason: err.message);
    }
  }
  final enumValue = _enumConstant(e);
  if (enumValue != null) {
    final directional = FlutterType.expressionIs(e, {'AlignmentDirectional'});
    return _Classified('literal',
        enumValue: enumValue,
        directional: directional ? true : null,
        reason: directional ? 'Start and end follow the text direction.' : 'Written in the code.');
  }
  if (isWrittenColor(e)) {
    return _Classified('literal', color: writtenColor(e), reason: 'A colour in the code.');
  }
  if (e is SimpleIdentifier && e.element == null) {
    return _Classified('unresolved', reason: 'Dart does not know `${e.name}`. Check the imports at the top of the file.');
  }
  if (_inspectedRoot case final root?) {
    final token = colorTokenOf(e, root);
    if (token != null) {
      _seenTokens[ctx.textOf(e)] = token.toJson();
      return _Classified('token',
          reason: token.hex == null
              ? 'Your colour ${token.name} (${token.valueText}).'
              : 'Your colour ${token.name} = ${token.hex}, from ${p.basename(token.file)}:${token.line}.');
    }
  }
  if (_isDeclarationReference(e)) {
    return _Classified('variable', reason: 'Comes from `${ctx.textOf(e)}`. Change it there, in the code.');
  }
  return _Classified('expression', reason: 'Worked out in the code (`${ctx.textOf(e)}`). Change it there.');
}

bool _looksLikeInsetsLiteral(Expression e) =>
    e is InstanceCreationExpression ||
    e is DotShorthandConstructorInvocation ||
    e is DotShorthandPropertyAccess ||
    (e is PrefixedIdentifier && e.identifier.name == 'zero');

double? _tryNumber(Expression e) {
  if (e is IntegerLiteral && e.value != null) return e.value!.toDouble();
  if (e is DoubleLiteral) return e.value;
  if (e is PrefixExpression && e.operator.lexeme == '-') {
    final n = _tryNumber(e.operand);
    if (n != null) return -n;
  }
  return null;
}

const _enumTypes = {'MainAxisAlignment', 'CrossAxisAlignment', 'FontWeight', 'FlexFit', 'Alignment', 'AlignmentDirectional', 'TextAlign', 'TextOverflow'};

String? _enumConstant(Expression e) {
  // `Alignment.center`, not `someValue.alignment`: the prefix must be the class.
  if (e is PrefixedIdentifier && FlutterType.expressionIs(e, _enumTypes) && e.prefix.element is InterfaceElement) {
    return e.identifier.name;
  }
  if (e is DotShorthandPropertyAccess) {
    final t = FlutterType.ofExpression(e);
    if (t != null && _enumTypes.contains(t.name)) return e.propertyName.name;
  }
  return null;
}

bool _referencesTheme(Expression e) {
  final probe = _ThemeProbe();
  e.accept(probe);
  return probe.found;
}

class _ThemeProbe extends RecursiveAstVisitor<void> {
  bool found = false;

  @override
  void visitMethodInvocation(MethodInvocation node) {
    final target = node.target;
    if (target is Identifier && _typeName(target) == 'Theme' && node.methodName.name == 'of') found = true;
    if (target is Identifier && _typeName(target) == 'MediaQuery') found = true;
    super.visitMethodInvocation(node);
  }
}

String _typeName(Identifier id) => id is PrefixedIdentifier ? id.identifier.name : (id as SimpleIdentifier).name;

bool _isDeclarationReference(Expression e) {
  switch (e) {
    case SimpleIdentifier():
      final element = e.element;
      return element != null && element is! InterfaceElement && element is! PrefixElement;
    case PrefixedIdentifier():
      final element = e.identifier.element;
      return element != null && element is! InterfaceElement;
    case PropertyAccess(:final target?):
      return _isDeclarationReference(target);
    default:
      return false;
  }
}


/// Visible, Opacity, Border, Shadow and Clip (Phase 7 S2): read from the
/// Visibility / Opacity wrapper around the widget (or the wrapper itself),
/// and from a Container's or DecoratedBox's BoxDecoration.
List<SourceProperty> _appearanceProperties(InstanceCreationExpression widget, String name, EditContext ctx, Set<String> blocked) {
  final ops = supportedWidgets[name] ?? const <String>{};
  final out = <SourceProperty>[];
  InstanceCreationExpression? wrapperOf(String wrapper) {
    bool isIt(InstanceCreationExpression e) => e.constructorName.name == null && FlutterType.expressionIs(e, {wrapper});
    if (name == wrapper && isIt(widget)) return widget;
    if (roleOf(widget) case NamedChildRole(:final parent) when isIt(parent)) return parent;
    return null;
  }

  if (ops.contains('setVisible') && !blocked.contains('setVisible')) {
    final w = wrapperOf('Visibility');
    final e = w == null ? null : findNamedArgument(w.argumentList, 'visible')?.argumentExpression;
    out.add(e == null
        ? SourceProperty(name: 'visible', state: 'default', present: false, text: 'true', enumValue: 'true', editableBy: 'setVisible',
            reason: w == null ? 'Shown. Hiding it wraps it in a Visibility.' : 'Not set. Flutter shows it.')
        : e is BooleanLiteral
            ? SourceProperty(name: 'visible', state: 'literal', present: true, text: ctx.textOf(e), enumValue: '${e.value}', editableBy: 'setVisible',
                reason: 'From the Visibility around it.')
            : SourceProperty(name: 'visible', state: 'variable', present: true, text: ctx.textOf(e), reason: 'Your code decides whether it shows. Change it in the code.'));
  }
  if (ops.contains('setOpacity') && !blocked.contains('setOpacity')) {
    final w = wrapperOf('Opacity');
    final e = w == null ? null : findNamedArgument(w.argumentList, 'opacity')?.argumentExpression;
    final n = e is IntegerLiteral || e is DoubleLiteral ? _tryNumber(e!) : null;
    out.add(e == null
        ? SourceProperty(name: 'opacity', state: 'default', present: false, text: '1', number: 1, editableBy: 'setOpacity',
            reason: 'Fully opaque. Lowering it wraps it in Opacity.')
        : n != null
            ? SourceProperty(name: 'opacity', state: 'literal', present: true, text: ctx.textOf(e), number: n, editableBy: 'setOpacity', reason: 'From the Opacity around it.')
            : SourceProperty(name: 'opacity', state: 'variable', present: true, text: ctx.textOf(e), reason: 'Your code decides how see-through it is. Change it in the code.'));
  }

  // BoxDecoration of a Container / DecoratedBox.
  if (ops.contains('setBorder') || ops.contains('setShadow')) {
    final decoration = findNamedArgument(widget.argumentList, 'decoration')?.argumentExpression;
    final box = decoration is InstanceCreationExpression && decoration.constructorName.name == null && FlutterType.expressionIs(decoration, {'BoxDecoration'})
        ? decoration
        : null;
    final noBox = decoration != null && box == null
        ? 'The look of this box comes from `${ctx.textOf(decoration)}`. Change it in the code.'
        : null;
    Expression? inBox(String n) => box == null ? null : findNamedArgument(box.argumentList, n)?.argumentExpression;

    if (ops.contains('setBorder') && !blocked.contains('setBorder')) {
      final b = inBox('border');
      if (noBox != null) {
        out.add(SourceProperty(name: 'border', state: 'expression', present: true, text: ctx.textOf(decoration!), reason: noBox));
      } else if (b == null) {
        out.add(SourceProperty(name: 'border', state: 'absent', present: false, editableBy: 'setBorder', reason: 'No border.'));
      } else {
        final args = switch (b) {
          InstanceCreationExpression(constructorName: ConstructorName(type: NamedType(name: Token(lexeme: 'Border')), name: SimpleIdentifier(name: 'all'))) => b.argumentList,
          MethodInvocation(target: SimpleIdentifier(name: 'Border'), methodName: SimpleIdentifier(name: 'all')) => b.argumentList,
          _ => null,
        };
        if (args == null) {
          out.add(SourceProperty(name: 'border', state: 'expression', present: true, text: ctx.textOf(b), reason: 'The sides are set one by one. Change them in the code.'));
        } else {
          final width = findNamedArgument(args, 'width')?.argumentExpression;
          final colorExpr = findNamedArgument(args, 'color')?.argumentExpression;
          final color = writtenColor(colorExpr);
          final colorToken = _tokenName(colorExpr);
          out.add(SourceProperty(
            name: 'border',
            state: 'literal',
            present: true,
            text: ctx.textOf(b),
            editableBy: 'setBorder',
            values: {
              'width': width == null ? 1 : (_tryNumber(width) ?? 1),
              if (color != null) 'color': color,
              if (colorToken != null) 'colorToken': colorToken,
            },
            reason: color == null && colorToken == null ? 'The colour comes from the code. Picking one here replaces it.' : 'The same border on every side.',
          ));
        }
      }
    }
    if (ops.contains('setShadow') && !blocked.contains('setShadow')) {
      final list = inBox('boxShadow');
      if (noBox != null) {
        out.add(SourceProperty(name: 'shadow', state: 'expression', present: true, text: ctx.textOf(decoration!), reason: noBox));
      } else if (list == null) {
        out.add(SourceProperty(name: 'shadow', state: 'absent', present: false, editableBy: 'setShadow', reason: 'No shadow.'));
      } else if (list is ListLiteral && list.elements.length == 1 && list.elements.first is InstanceCreationExpression) {
        final s = (list.elements.first as InstanceCreationExpression).argumentList;
        double num(String n) {
          final e = findNamedArgument(s, n)?.argumentExpression;
          return e == null ? 0 : (_tryNumber(e) ?? 0);
        }
        final offset = findNamedArgument(s, 'offset')?.argumentExpression;
        final xy = offset is InstanceCreationExpression ? positionalArguments(offset.argumentList) : const <Expression>[];
        final colorExpr = findNamedArgument(s, 'color')?.argumentExpression;
        final color = writtenColor(colorExpr);
        final colorToken = _tokenName(colorExpr);
        out.add(SourceProperty(
          name: 'shadow',
          state: 'literal',
          present: true,
          text: ctx.textOf(list),
          editableBy: 'setShadow',
          values: {
            'blur': num('blurRadius'),
            'spread': num('spreadRadius'),
            'x': xy.length == 2 ? (_tryNumber(xy[0]) ?? 0) : 0,
            'y': xy.length == 2 ? (_tryNumber(xy[1]) ?? 0) : 0,
            if (color != null) 'color': color,
            if (colorToken != null) 'colorToken': colorToken,
          },
          reason: 'One shadow.',
        ));
      } else {
        out.add(SourceProperty(name: 'shadow', state: 'expression', present: true, text: ctx.textOf(list), reason: 'This shadow has several layers. Change it in the code.'));
      }
    }
  }
  if (ops.contains('setClip') && !blocked.contains('setClip')) {
    final e = findNamedArgument(widget.argumentList, 'clipBehavior')?.argumentExpression;
    final fallback = name == 'Stack' ? 'hardEdge' : 'none';
    out.add(e == null
        ? SourceProperty(name: 'clip', state: 'default', present: false, text: 'Clip.$fallback', enumValue: fallback, editableBy: 'setClip',
            reason: name == 'Container' && findNamedArgument(widget.argumentList, 'decoration') == null
                ? 'Not clipped. A Container clips only with a corner radius, border or background.'
                : 'Not set. Flutter uses $fallback.')
        : e is PrefixedIdentifier && e.prefix.name == 'Clip'
            ? SourceProperty(name: 'clip', state: 'literal', present: true, text: ctx.textOf(e), enumValue: e.identifier.name, editableBy: 'setClip', reason: 'Written in the code.')
            : SourceProperty(name: 'clip', state: 'variable', present: true, text: ctx.textOf(e), reason: 'Your code decides how it is clipped. Change it in the code.'));
  }
  return out;
}

/// Inspection is synchronous: the package root and the tokens met while
/// classifying the current widget (by expression text) live here for its
/// duration (Phase 7 S3).
String? _inspectedRoot;
final _seenTokens = <String, Map<String, Object?>>{};

/// Attaches the tokens met during classification. A package colour token is
/// editable by `setColor` (switching to another token or a literal).
List<SourceProperty> _withTokens(List<SourceProperty> props, String widget, Set<String> blocked) {
  final colours = {...?colorArguments[widget]?.values};
  return [
    for (final prop in props)
      if (_seenTokens[prop.text ?? ''] case final t?)
        prop.withToken(t,
            editableBy: prop.state == 'token' && colours.contains(prop.name) && !blocked.contains('setColor') ? 'setColor' : null)
      else
        prop,
  ];
}

/// The package colour token [e] names, if any (Phase 7 S3).
String? _tokenName(Expression? e) {
  final root = _inspectedRoot;
  if (e == null || root == null) return null;
  return colorTokenOf(e, root)?.name;
}
