import 'dart:io';

import 'package:analyzer/dart/analysis/utilities.dart';
import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/ast/visitor.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:path/path.dart' as p;

import '../diff/source_edit.dart';
import '../errors.dart';
import 'edit_context.dart';
import 'flutter_types.dart';
import 'imports.dart';

/// Phase 7 S3: colour tokens.
///
/// A token is a `const` Color declared in the user's own package: a
/// `static const` field (`BrewColors.caramel`) or a top-level `const`. Flutter
/// and SDK constants (`Colors.red`) are palette constants, not tokens.
class ColorToken {
  ColorToken({
    required this.name,
    required this.file,
    required this.line,
    required this.argb,
    required this.valueOffset,
    required this.valueLength,
    required this.valueText,
    this.libraryUri,
  });

  /// As written at a use site: `BrewColors.caramel` or `brandRed`.
  final String name;

  /// Absolute path of the declaring file.
  final String file;

  /// 1-based line of the declaration's name.
  final int line;

  /// The value when the initializer is a `Color(0x...)` literal; else null.
  final int? argb;

  /// The initializer in [file], for "Edit token value".
  final int valueOffset;
  final int valueLength;
  final String valueText;

  /// `package:brew_app/theme.dart`, for imports.
  final String? libraryUri;

  String? get hex => argb == null ? null : '#${argb!.toRadixString(16).toUpperCase().padLeft(8, '0')}';

  Map<String, Object?> toJson() => {
        'name': name,
        'file': file,
        'line': line,
        if (hex != null) 'value': hex,
        'valueText': valueText,
        if (libraryUri != null) 'library': libraryUri,
      };
}

/// The token [e] refers to, or null when [e] is not a reference to a const
/// Color of the package rooted at [packageRoot].
ColorToken? colorTokenOf(Expression e, String packageRoot) {
  final (Element? element, String written) = switch (e) {
    PrefixedIdentifier() => (e.identifier.element, '${e.prefix.name}.${e.identifier.name}'),
    PropertyAccess(target: SimpleIdentifier(:final name) || PrefixedIdentifier(name: final name)) =>
      (e.propertyName.element, '$name.${e.propertyName.name}'),
    SimpleIdentifier() => (e.element, e.name),
    _ => (null, ''),
  };
  final variable = switch (element) {
    PropertyAccessorElement(:final variable) => variable,
    VariableElement() => element,
    _ => null,
  };
  if (variable == null || !variable.isConst) return null;
  if (variable is FieldElement && !variable.isStatic) return null;
  if (!FlutterType.expressionIs(e, {'Color'})) return null;
  final fragment = variable.firstFragment;
  final file = fragment.libraryFragment?.source.fullName;
  if (file == null || !p.isWithin(packageRoot, file)) return null;
  final library = variable.library?.uri.toString();
  return _readDeclaration(written, file, fragment.nameOffset, library);
}

/// Reads the declaration at [nameOffset] in [file] (unresolved parse).
ColorToken? _readDeclaration(String name, String file, int? nameOffset, String? library) {
  if (nameOffset == null) return null;
  final String content;
  try {
    content = File(file).readAsStringSync();
  } on FileSystemException {
    return null;
  }
  final unit = parseString(content: content, path: file, throwIfDiagnostics: false).unit;
  VariableDeclaration? found;
  unit.accept(_FindDeclaration(nameOffset, (d) => found = d));
  final init = found?.initializer;
  if (found == null || init == null) return null;
  return ColorToken(
    name: name,
    file: file,
    line: unit.lineInfo.getLocation(nameOffset).lineNumber,
    argb: colorLiteralValue(init),
    valueOffset: init.offset,
    valueLength: init.length,
    valueText: content.substring(init.offset, init.end),
    libraryUri: library,
  );
}

/// The ARGB value of `Color(0x...)` / `const Color(0x...)`; null otherwise.
int? colorLiteralValue(Expression e) {
  final (String? type, String? ctor, ArgumentList? args) = switch (e) {
    InstanceCreationExpression() => (e.constructorName.type.name.lexeme, e.constructorName.name?.name, e.argumentList),
    MethodInvocation(target: null) => (e.methodName.name, null, e.argumentList),
    _ => (null, null, null),
  };
  if (type != 'Color' || ctor != null || args == null || args.arguments.length != 1) return null;
  final v = args.arguments.single;
  return v is IntegerLiteral ? v.value : null;
}

class _FindDeclaration extends GeneralizingAstVisitor<void> {
  _FindDeclaration(this.offset, this.found);
  final int offset;
  final void Function(VariableDeclaration) found;

  @override
  void visitVariableDeclaration(VariableDeclaration node) {
    if (node.name.offset == offset) found(node);
  }
}

/// Every const Color token declared in `lib/` of the package at [packageRoot]:
/// static const fields (`Class.name`) and top-level consts (`name`), found by
/// an unresolved parse. Only declarations whose initializer is a
/// `Color(0x...)` literal, or whose type is written `Color`, are listed.
List<ColorToken> listColorTokens(String packageRoot, {String? directory}) {
  final lib = Directory(directory ?? p.join(packageRoot, 'lib'));
  if (!lib.existsSync()) return const [];
  final pubspec = File(p.join(packageRoot, 'pubspec.yaml'));
  final package = pubspec.existsSync()
      ? RegExp(r'^name:\s*(\S+)', multiLine: true).firstMatch(pubspec.readAsStringSync())?.group(1)
      : null;
  final out = <ColorToken>[];
  for (final f in lib.listSync(recursive: true).whereType<File>()) {
    if (!f.path.endsWith('.dart') || f.path.endsWith('.g.dart') || f.path.endsWith('.freezed.dart')) continue;
    final content = f.readAsStringSync();
    if (!content.contains('Color')) continue;
    final unit = parseString(content: content, path: f.path, throwIfDiagnostics: false).unit;
    final library = package == null ? null : 'package:$package/${p.posix.joinAll(p.split(p.relative(f.path, from: lib.path)))}';
    void add(String name, VariableDeclaration d, TypeAnnotation? type) {
      final init = d.initializer;
      if (init == null) return;
      final argb = colorLiteralValue(init);
      final typed = type is NamedType && type.name.lexeme == 'Color';
      if (argb == null && !typed) return;
      out.add(ColorToken(
        name: name,
        file: p.normalize(f.absolute.path),
        line: unit.lineInfo.getLocation(d.name.offset).lineNumber,
        argb: argb,
        valueOffset: init.offset,
        valueLength: init.length,
        valueText: content.substring(init.offset, init.end),
        libraryUri: library,
      ));
    }

    for (final decl in unit.declarations) {
      if (decl is TopLevelVariableDeclaration && decl.variables.isConst) {
        for (final v in decl.variables.variables) {
          if (!v.name.lexeme.startsWith('_')) add(v.name.lexeme, v, decl.variables.type);
        }
      } else if (decl is ClassDeclaration) {
        final cls = decl.namePart.typeName.lexeme;
        if (cls.startsWith('_')) continue;
        for (final m in decl.body is BlockClassBody ? (decl.body as BlockClassBody).members : const <ClassMember>[]) {
          if (m is FieldDeclaration && m.isStatic && m.fields.isConst) {
            for (final v in m.fields.variables) {
              if (!v.name.lexeme.startsWith('_')) add('$cls.${v.name.lexeme}', v, m.fields.type);
            }
          }
        }
      }
    }
  }
  out.sort((a, b) => a.name.compareTo(b.name));
  return out;
}


/// The token [name] of the package at [packageRoot], or a refusal.
ColorToken findColorToken(String packageRoot, String name) {
  for (final t in listColorTokens(packageRoot)) {
    if (t.name == name) return t;
  }
  throw EngineException(ErrorCode.invalidOperation, 'The colour $name is not in your app\'s code any more. Press Refresh, then pick another one.');
}

/// An `import` of [token]'s library when [unit] (the file [path]) can't see it
/// yet; null when it is declared in this file or already imported.
SourceEdit? tokenImport(ColorToken token, CompilationUnit unit, String path, String packageRoot, EditContext ctx) {
  if (p.equals(token.file, path)) return null;
  for (final d in unit.directives.whereType<ImportDirective>()) {
    final imported = d.libraryImport?.importedLibrary?.firstFragment.source.fullName;
    if (imported != null && p.equals(imported, token.file)) return null;
    if (d.uri.stringValue == token.libraryUri) return null;
  }
  final uri = importUriFor(unit, path, libraryFile: token.file, libraryUri: token.libraryUri ?? '', packageRoot: packageRoot);
  return addImport(unit, uri, ctx);
}

/// The edit that sets [token]'s initializer to [literal]. Only a literal
/// initializer (`Color(0x...)`, `Color.fromARGB(...)`, `Colors.*`) is replaced.
SourceEdit tokenValueEdit(ColorToken token, String literal, String content) {
  if (content.substring(token.valueOffset, token.valueOffset + token.valueLength) != token.valueText) {
    throw const EngineException(ErrorCode.staleSource, 'This colour changed in the code meanwhile. Try again.');
  }
  final v = token.valueText.trim();
  final literalForm = RegExp(r'^(const\s+)?Color(\.fromARGB|\.fromRGBO)?\(').hasMatch(v) || RegExp(r'^Colors\.\w+$').hasMatch(v);
  if (!literalForm) {
    throw EngineException(ErrorCode.nonLiteralValue,
        '${token.name} comes from `${token.valueText}`. Change it in the code.');
  }
  return SourceEdit(token.valueOffset, token.valueLength, literal);
}
