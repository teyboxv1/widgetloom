import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';

/// Canonical constructor call (without type prefix) for [v], per the
/// canonicalisation table in docs/05-visual-operations-protocol.md.
String canonicalEdgeInsets(EdgeValues v, {required bool directional}) {
  String n(double x) => formatNumber(x);
  if (v.allEqual) return 'all(${n(v.left)})';
  if (v.isSymmetric) {
    final parts = [
      if (v.left != 0) 'horizontal: ${n(v.left)}',
      if (v.top != 0) 'vertical: ${n(v.top)}',
    ];
    return 'symmetric(${parts.join(', ')})';
  }
  final ctor = directional ? 'fromSTEB' : 'fromLTRB';
  return '$ctor(${n(v.left)}, ${n(v.top)}, ${n(v.right)}, ${n(v.bottom)})';
}

/// A recognised `EdgeInsets` / `EdgeInsetsDirectional` literal expression.
class EdgeInsetsLiteral {
  EdgeInsetsLiteral._({
    required this.node,
    required this.directional,
    required this.ctor,
    required this.args,
    required this.typeText,
    required this.hasConstKeyword,
  });

  final Expression node;
  final bool directional;

  /// `all`, `symmetric`, `only`, `fromLTRB`, `fromSTEB` or `zero`.
  final String ctor;
  final ArgumentList? args;

  /// Source text before `.ctor`, e.g. `EdgeInsets`, `ui.EdgeInsets`, or empty
  /// for dot shorthands (`.all(12)`).
  final String typeText;
  final bool hasConstKeyword;

  static const _ctors = {'all', 'symmetric', 'only', 'fromLTRB', 'fromSTEB'};

  static EdgeInsetsLiteral parse(Expression e, EditContext ctx) {
    final type = FlutterType.ofExpression(e);
    final isEdgeInsets =
        type != null && type.isFlutter && edgeInsetsTypes.contains(type.name);
    final directional = type?.name == 'EdgeInsetsDirectional';

    if (isEdgeInsets) {
      if (e is InstanceCreationExpression) {
        final ctor = e.constructorName.name?.name ?? '';
        if (_ctors.contains(ctor)) {
          return EdgeInsetsLiteral._(
            node: e,
            directional: directional,
            ctor: ctor,
            args: e.argumentList,
            typeText: ctx.textOf(e.constructorName.type),
            hasConstKeyword: e.keyword?.lexeme == 'const',
          );
        }
      } else if (e is DotShorthandConstructorInvocation) {
        final ctor = e.constructorName.name;
        if (_ctors.contains(ctor)) {
          return EdgeInsetsLiteral._(
            node: e,
            directional: directional,
            ctor: ctor,
            args: e.argumentList,
            typeText: '',
            hasConstKeyword: e.constKeyword != null,
          );
        }
      } else if (e is PrefixedIdentifier && e.identifier.name == 'zero') {
        return EdgeInsetsLiteral._(
          node: e,
          directional: directional,
          ctor: 'zero',
          args: null,
          typeText: ctx.textOf(e.prefix),
          hasConstKeyword: false,
        );
      } else if (e is DotShorthandPropertyAccess &&
          e.propertyName.name == 'zero') {
        return EdgeInsetsLiteral._(
          node: e,
          directional: directional,
          ctor: 'zero',
          args: null,
          typeText: '',
          hasConstKeyword: false,
        );
      }
    }

    final text = ctx.textOf(e);
    if (text.contains('Theme.of') || text.contains('MediaQuery.')) {
      throw EngineException(
        ErrorCode.themeDerivedValue,
        'This spacing follows the app theme or the screen (`$text`). Change it in the code.',
      );
    }
    throw EngineException(
      ErrorCode.nonLiteralValue,
      'This spacing comes from `$text`. Change it in the code.',
    );
  }

  String get _startName => directional ? 'start' : 'left';
  String get _endName => directional ? 'end' : 'right';

  Map<String, double> _namedValues(EditContext ctx) => {
        for (final arg in args!.arguments)
          if (arg is NamedArgument)
            arg.name.lexeme:
                readNumber(arg.argumentExpression, ctx, 'spacing'),
      };

  List<Expression> _positional(EditContext ctx) {
    final p = positionalArguments(args!);
    for (final e in p) {
      readNumber(e, ctx, 'spacing');
    }
    return p;
  }

  EdgeValues currentValues(EditContext ctx) {
    switch (ctor) {
      case 'zero':
        return const EdgeValues.all(0);
      case 'all':
        return EdgeValues.all(readNumber(_positional(ctx).single, ctx, 'spacing'));
      case 'fromLTRB':
      case 'fromSTEB':
        final p = _positional(ctx).map((e) => readNumber(e, ctx, 'spacing')).toList();
        return EdgeValues(p[0], p[1], p[2], p[3]);
      case 'symmetric':
        final m = _namedValues(ctx);
        final h = m['horizontal'] ?? 0, v = m['vertical'] ?? 0;
        return EdgeValues(h, v, h, v);
      default: // only
        final m = _namedValues(ctx);
        return EdgeValues(m[_startName] ?? 0, m['top'] ?? 0,
            m[_endName] ?? 0, m['bottom'] ?? 0);
    }
  }

  /// Minimal edits for the new value: edit only the literals that change when
  /// the current constructor form can express [v]; otherwise replace this
  /// expression with the canonical form.
  List<SourceEdit> editsFor(EdgeValues v, EditContext ctx) {
    if (currentValues(ctx) == v) return const [];
    switch (ctor) {
      case 'all' when v.allEqual:
        return [?replaceNumber(_positional(ctx).single, v.left, ctx)];
      case 'fromLTRB' || 'fromSTEB':
        final p = _positional(ctx);
        return [
          ?replaceNumber(p[0], v.left, ctx),
          ?replaceNumber(p[1], v.top, ctx),
          ?replaceNumber(p[2], v.right, ctx),
          ?replaceNumber(p[3], v.bottom, ctx),
        ];
      case 'symmetric' when v.isSymmetric:
        return _editNamed({'horizontal': v.left, 'vertical': v.top}, ctx);
      case 'only':
        return _editNamed({
          _startName: v.left,
          'top': v.top,
          _endName: v.right,
          'bottom': v.bottom,
        }, ctx);
    }
    return [_replaceWhole(v, ctx)];
  }

  List<SourceEdit> _editNamed(Map<String, double> wanted, EditContext ctx) {
    final edits = <SourceEdit>[];
    final inserts = <String>[];
    wanted.forEach((name, value) {
      final arg = findNamedArgument(args!, name);
      if (arg != null) {
        final e = replaceNumber(arg.argumentExpression, value, ctx);
        if (e != null) edits.add(e);
      } else if (value != 0) {
        inserts.add('$name: ${formatNumber(value)}');
      }
    });
    if (inserts.isNotEmpty) {
      edits.add(insertNamedArgument(args!, inserts.join(', '), ctx));
    }
    return edits;
  }

  SourceEdit _replaceWhole(EdgeValues v, EditContext ctx) {
    final keepConst = hasConstKeyword ||
        (ctor == 'zero' && !node.inConstantContext);
    final canonical = canonicalEdgeInsets(v, directional: directional);
    // A shorthand resolved against EdgeInsetsGeometry may not offer
    // fromLTRB, so spell out the concrete type for non-trivial forms.
    final isGeometry = FlutterType.ofExpression(node)?.name == 'EdgeInsetsGeometry';
    final prefix = typeText.isEmpty && isGeometry && canonical.startsWith('from')
        ? 'EdgeInsets'
        : typeText;
    final text = '${keepConst ? 'const ' : ''}$prefix.$canonical';
    return SourceEdit(node.offset, node.length, text);
  }
}

/// Sets the EdgeInsets-valued argument [argName] of [list], inserting it if
/// it is missing. [host] is the invocation that owns [list].
List<SourceEdit> setEdgeInsetsArgument(ArgumentList list, Expression host,
    String argName, EdgeValues v, EditContext ctx) {
  final arg = findNamedArgument(list, argName);
  if (arg != null) {
    return EdgeInsetsLiteral.parse(arg.argumentExpression, ctx).editsFor(v, ctx);
  }
  final value = '${constPrefixFor(host)}EdgeInsets.'
      '${canonicalEdgeInsets(v, directional: false)}';
  return [insertNamedArgument(list, '$argName: $value', ctx)];
}
