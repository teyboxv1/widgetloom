import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/element/element.dart';

import '../index/project_symbols.dart' show colorHex;
import 'flutter_types.dart';

/// Whether [e] writes a colour out: `Color(0x...)`, `Color.fromARGB(...)` or
/// `Color.fromRGBO(...)` with plain numbers, or a palette colour
/// (`Colors.red`, `Colors.grey[700]`, `Colors.grey.shade700`).
bool isWrittenColor(Expression e) {
  if (e is! InstanceCreationExpression) return _isPalette(e);
  final t = FlutterType.ofExpression(e);
  if (t == null || t.libraryUri != 'dart:ui' || t.name != 'Color') return false;
  final args = e.argumentList.arguments;
  return switch (e.constructorName.name?.name) {
    null => args.length == 1 && args.single is IntegerLiteral,
    'fromARGB' => args.length == 4 && args.every((a) => a is IntegerLiteral),
    'fromRGBO' => args.length == 4 && args.take(3).every((a) => a is IntegerLiteral) && (args[3] is IntegerLiteral || args[3] is DoubleLiteral),
    _ => false,
  };
}

/// The value of an [isWrittenColor] expression as `#AARRGGBB`, whichever way
/// it is written; null for any other.
String? writtenColor(Expression? e) {
  if (e == null || !isWrittenColor(e)) return null;
  if (e is InstanceCreationExpression) {
    final args = e.argumentList.arguments;
    int int8(int i) => (args[i] as IntegerLiteral).value ?? 0;
    final argb = switch (e.constructorName.name?.name) {
      'fromARGB' => _argb(int8(0), int8(1), int8(2), int8(3)),
      'fromRGBO' => _argb((_double(args[3]) * 255).round(), int8(0), int8(1), int8(2)),
      _ => (args.single as IntegerLiteral).value,
    };
    return argb == null ? null : '#${(argb & 0xFFFFFFFF).toRadixString(16).toUpperCase().padLeft(8, '0')}';
  }
  // `Colors.red[100]` and `Colors.red.shade100` are read from the constant's swatch: neither is a constant itself.
  final (base, shade) = switch (e) {
    IndexExpression(:final target?, index: IntegerLiteral(:final value)) => (target, value),
    PropertyAccess(:final target?, :final propertyName) when propertyName.name.startsWith('shade') =>
      (target, int.tryParse(propertyName.name.substring(5))),
    _ => (e, null),
  };
  return colorHex(base.computeConstantValue()?.value, shade: shade);
}

int _argb(int a, int r, int g, int b) => ((a & 0xFF) << 24) | ((r & 0xFF) << 16) | ((g & 0xFF) << 8) | (b & 0xFF);

double _double(Argument e) => e is IntegerLiteral ? (e.value ?? 0).toDouble() : (e as DoubleLiteral).value;

bool _isPalette(Expression e) {
  final t = FlutterType.ofExpression(e);
  if (t == null) return false;
  final color = t.libraryUri == 'dart:ui' && t.name == 'Color' || isSwatch(t);
  if (!color) return false;
  var current = e;
  while (true) {
    switch (current) {
      case IndexExpression(:final target?, :final index) when index is IntegerLiteral:
        current = target;
      case PropertyAccess(:final target?):
        current = target;
      case PrefixedIdentifier(:final prefix):
        final element = prefix.element;
        return element is InterfaceElement &&
            const {'Colors', 'CupertinoColors'}.contains(element.name) &&
            element.library.uri.toString().startsWith('package:flutter/');
      default:
        return false;
    }
  }
}

/// A colour with shades, which a plain `Color` can't stand in for everywhere.
bool isSwatch(FlutterType t) => t.isFlutter && const {'MaterialColor', 'MaterialAccentColor'}.contains(t.name);
