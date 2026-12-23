import 'package:analyzer/dart/ast/ast.dart';
import 'package:analyzer/dart/constant/value.dart';
import 'package:analyzer/dart/element/element.dart';
import 'package:analyzer/dart/element/nullability_suffix.dart';
import 'package:analyzer/dart/element/type.dart';

/// One of the project's own objects a preview can show: [code] names it
/// (`drinks[2]`), [label] says which one it is (`Flat white`).
typedef Sample = ({String code, String label, String library, bool constant, Element element});

/// More would not fit a list to pick from.
const maxSamples = 60;

/// Whether samples are looked for: an object of a class of the project (or a
/// list of them), which can't be typed.
InterfaceType? sampleType(DartType type) {
  if (type is! InterfaceType) return null;
  if (type.isDartCoreList) return sampleType(type.typeArguments.single) == null ? null : type;
  final uri = type.element.library.uri;
  final own = !uri.isScheme('dart') && !uri.toString().startsWith('package:flutter/');
  return own && type.element is! EnumElement ? type : null;
}

/// The public top-level and static constants and finals of [library] that
/// are a [wanted], and the entries of its constant lists that are.
/// [constant] leaves out what can't stand in a `const` call.
List<Sample> samplesIn(LibraryElement library, InterfaceType wanted, {bool constant = false}) {
  final out = <Sample>[];
  final uri = library.uri.toString();
  void add(VariableElement v, String code, Element visible) {
    final name = v.name;
    if (name == null || name.startsWith('_') || !(v.isConst || v.isFinal)) return;
    final value = v.isConst ? v.computeConstantValue() : null;
    if (_fits(v.type, wanted)) {
      if (constant && !v.isConst) return;
      out.add((code: code, label: _labelOf(value) ?? name, library: uri, constant: v.isConst, element: visible));
      return;
    }
    if (constant || !v.type.isDartCoreList) return;
    for (final (i, item) in (value?.toListValue() ?? const <DartObject>[]).indexed) {
      final type = item.type;
      // The list's own type decides what the code may pass.
      if (type == null || !_fits(type, wanted) || !_fits((v.type as InterfaceType).typeArguments.single, wanted)) continue;
      out.add((code: '$code[$i]', label: _labelOf(item) ?? '$name ${i + 1}', library: uri, constant: false, element: visible));
    }
  }

  for (final v in library.topLevelVariables) {
    add(v, v.name ?? '', v.getter ?? v);
  }
  for (final cls in library.classes) {
    if (cls.isPrivate) continue;
    for (final f in cls.fields) {
      if (f.isStatic) add(f, '${cls.name}.${f.name}', cls);
    }
  }
  return out;
}

/// Whether a value of type [have] can be passed for [want]. By name and
/// library: the two may come from different readings of the project.
bool _fits(DartType have, DartType want) {
  if (want is! InterfaceType || have is! InterfaceType) return false;
  if (have.nullabilitySuffix == NullabilitySuffix.question && want.nullabilitySuffix != NullabilitySuffix.question) return false;
  for (final t in [have, ...have.allSupertypes]) {
    if (t.element.name != want.element.name || t.element.library.uri != want.element.library.uri) continue;
    for (var i = 0; i < want.typeArguments.length; i++) {
      if (!_fits(t.typeArguments[i], want.typeArguments[i])) return false;
    }
    return true;
  }
  return false;
}

/// What the object calls itself: its `name`, `title` or `label`, else its first text.
String? _labelOf(DartObject? object) {
  String? text(String field) {
    var holder = object;
    // What a class inherits is kept apart.
    while (holder != null && holder.getField(field) == null) {
      holder = holder.getField('(super)');
    }
    final s = holder?.getField(field)?.toStringValue()?.trim();
    return s == null || s.isEmpty ? null : s.length > 60 ? '${s.substring(0, 59)}…' : s;
  }

  for (final field in const ['name', 'title', 'label']) {
    if (text(field) case final found?) return found;
  }
  final type = object?.type;
  if (type is! InterfaceType) return null;
  for (final f in type.element.fields) {
    if (f.isStatic || f.name == null) continue;
    if (text(f.name!) case final found?) return found;
  }
  return null;
}

/// The parameter [name] of the constructor [widget] calls.
FormalParameterElement? parameterOf(InstanceCreationExpression widget, String name) =>
    widget.constructorName.element?.formalParameters.where((p) => p.name == name).firstOrNull;

/// Whether what [widget] passes has to be constant, because the code around it is.
bool needsConstant(InstanceCreationExpression widget) => widget.keyword == null && widget.inConstantContext;
