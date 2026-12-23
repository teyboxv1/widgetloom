import 'package:dart_code_engine/dart_code_engine.dart';

import 'inspector.dart';

/// Why a widget is (not) editable. Mirrors `EditKind` in packages/protocol.
abstract final class EditKind {
  static const editable = 'editable';

  /// One constructor builds several widgets on screen (a reused component,
  /// list items, builders). Editable: the edit changes all of them, so the
  /// host always previews it first.
  static const repeated = 'repeated';

  /// A widget class declared in the user's project.
  static const custom = 'custom';

  /// A Flutter widget the engine has no operations for yet.
  static const unsupported = 'unsupported';
}

/// Flattens the inspector summary tree into `WidgetRecord`s: only widgets
/// created by the local project, re-parented to their nearest local
/// ancestor, each with an edit classification.
///
/// [projectClassesFor] returns the class names declared in the package that
/// contains a given source file.
({List<String> rootIds, List<Map<String, Object?>> records}) widgetRecords(
  WidgetNode root,
  Set<String> Function(String file) projectClassesFor,
) {
  final records = <Map<String, Object?>>[];
  final perLocation = <String, List<Map<String, Object?>>>{};

  List<String> collect(WidgetNode n, String? parentId) {
    final id = n.valueId;
    if (!n.createdByLocalProject || id == null) {
      return [for (final c in n.children) ...collect(c, parentId)];
    }
    final loc = n.location;
    final record = <String, Object?>{
      'runtimeId': id,
      'widgetType': n.type,
      'description': n.description,
      'parentRuntimeId': parentId,
      if (loc != null)
        'source': {'file': loc.filePath, 'line': loc.line, 'column': loc.column},
      'createdByLocalProject': true,
      // The layout reply says it for every widget and keeps it up to date; this one is there first.
      if (n.type == 'Text' || n.type == 'RichText')
        if (n.json['textPreview'] case final String shown)
          if (shortLabel(shown) case final text?) 'text': text,
    };
    records.add(record);
    if (loc != null) {
      (perLocation['${loc.filePath}:${loc.line}:${loc.column}'] ??= []).add(record);
    }
    record['children'] = [for (final c in n.children) ...collect(c, id)];
    return [id];
  }

  final rootIds = collect(root, null);

  for (final group in perLocation.values) {
    for (final (i, r) in group.indexed) {
      r['repeatIndex'] = i;
      r['repeatCount'] = group.length;
    }
  }

  for (final r in records) {
    final type = r['widgetType'] as String;
    final className = type.split('<').first;
    final ops = supportedWidgets[className];
    final file = (r['source'] as Map?)?['file'] as String?;
    final count = r['repeatCount'] as int? ?? 1;
    final String kind;
    final String? reason;
    if (file != null && projectClassesFor(file).contains(className)) {
      kind = EditKind.custom;
      reason = '$className is your own widget. Choose Edit $className to see its previews, or change it in its code.';
    } else if (ops == null) {
      kind = EditKind.unsupported;
      reason = "Widgetloom can't change ${RegExp('^[AEIOU]').hasMatch(className) ? 'an' : 'a'} $className here. Select a widget inside or around it, or change it in the code.";
    } else if (count > 1) {
      kind = EditKind.repeated;
      reason = null;
    } else {
      kind = EditKind.editable;
      reason = null;
    }
    r['editKind'] = kind;
    final editable = kind == EditKind.editable || kind == EditKind.repeated;
    r['editable'] = editable;
    r['supportedOperations'] = editable ? ops!.toList() : const <String>[];
    if (reason != null) r['unsupportedReason'] = reason;
  }
  return (rootIds: rootIds, records: records);
}
