/// Widgetloom Dart transformation engine.
library;

export 'src/diff/source_edit.dart';
export 'src/diff/unified_diff.dart';
export 'src/engine.dart';
export 'src/inspect/source_values.dart'
    show InspectRequest, InspectResult, InspectTarget, SourceProperty, UnavailableOperation;
export 'src/errors.dart';
export 'src/index/project_symbols.dart';
export 'src/operations.dart';
export 'src/project_index.dart';
export 'src/transforms/flutter_types.dart' show colorArguments, supportedWidgets;
export 'src/transforms/list_entries.dart' show ListEntry, mapChildrenToEntries;
export 'src/transforms/tokens.dart' show ColorToken, listColorTokens;
