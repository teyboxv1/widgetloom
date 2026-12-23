import 'package:analyzer/dart/ast/ast.dart';

import '../diff/source_edit.dart';
import '../errors.dart';
import '../operations.dart';
import 'edit_context.dart';
import 'flutter_types.dart';

/// `textAlign:`, `maxLines:` and `overflow:` of a `Text(...)`, in one edit.
List<SourceEdit> setTextLayout(InstanceCreationExpression text, SetTextLayout op, EditContext ctx) {
  final list = text.argumentList;
  final edits = <SourceEdit>[];
  final inserts = <String>[];

  void enumArg(String name, String type, String? value) {
    if (value == null) return;
    final arg = findNamedArgument(list, name);
    if (arg == null) {
      inserts.add('$name: $type.$value');
      return;
    }
    final e = arg.argumentExpression;
    final SimpleIdentifier id;
    if (e is PrefixedIdentifier && FlutterType.expressionIs(e, {type})) {
      id = e.identifier;
    } else if (e is DotShorthandPropertyAccess) {
      id = e.propertyName;
    } else {
      throw EngineException(ErrorCode.nonLiteralValue, 'The ${name == 'textAlign' ? 'alignment' : 'overflow'} of this Text comes from `${ctx.textOf(e)}`. Change it in the code.');
    }
    if (id.name != value) edits.add(SourceEdit(id.offset, id.length, value));
  }

  enumArg('textAlign', 'TextAlign', op.textAlign);
  enumArg('overflow', 'TextOverflow', op.overflow);
  if (op.maxLines case final lines?) {
    final arg = findNamedArgument(list, 'maxLines');
    if (arg == null) {
      inserts.add('maxLines: $lines');
    } else {
      final e = arg.argumentExpression;
      if (e is! IntegerLiteral) {
        throw EngineException(ErrorCode.nonLiteralValue, 'The line limit of this Text comes from `${ctx.textOf(e)}`. Change it in the code.');
      }
      if (e.value != lines) edits.add(SourceEdit(e.offset, e.length, '$lines'));
    }
  }
  if (inserts.isNotEmpty) edits.add(insertNamedArgument(list, inserts.join(', '), ctx));
  return edits;
}
