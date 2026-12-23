import 'package:analyzer/dart/ast/ast.dart';

import '../errors.dart';

/// The standard-library insert templates (Phase 7 S6): idiomatic Material
/// code with stub callbacks and literal values. Widgetloom never writes
/// state management, so a Switch is `value: false` with `onChanged: (value) {}`.
///
/// [code] uses `\n` and two-space relative indentation; the caller re-indents
/// it at the insertion point. [constable] means the whole expression can be
/// `const` (the caller adds the keyword unless the target is already a
/// constant context). Templates that are not constable have callbacks, and
/// are refused inside a constant context.
class StandardTemplate {
  const StandardTemplate(this.code, {required this.constable, this.slot, this.needsWidth = false});

  final String code;
  final bool constable;

  /// The Scaffold argument it belongs in (FAB, NavigationBar); null for
  /// templates that go into a `children:` list.
  final String? slot;

  /// Needs a bounded width (TextField, ListTile...): wrapped in `Expanded`
  /// inside a Row, refused in a horizontal list.
  final bool needsWidth;
}

const standardTemplates = <String, StandardTemplate>{
  'FilledButton': StandardTemplate(
    "FilledButton(onPressed: () {}, child: const Text('Button'))",
    constable: false,
  ),
  'OutlinedButton': StandardTemplate(
    "OutlinedButton(onPressed: () {}, child: const Text('Button'))",
    constable: false,
  ),
  'TextButton': StandardTemplate(
    "TextButton(onPressed: () {}, child: const Text('Button'))",
    constable: false,
  ),
  'TextField': StandardTemplate(
    "TextField(decoration: InputDecoration(labelText: 'Label'))",
    constable: true,
    needsWidth: true,
  ),
  'Switch': StandardTemplate(
    'Switch(value: false, onChanged: (value) {})',
    constable: false,
  ),
  'Slider': StandardTemplate(
    'Slider(value: 0.5, onChanged: (value) {})',
    constable: false,
  ),
  'Checkbox': StandardTemplate(
    'Checkbox(value: false, onChanged: (value) {})',
    constable: false,
  ),
  'Radio': StandardTemplate(
    'RadioGroup<int>(\n'
    '  groupValue: 0,\n'
    '  onChanged: (value) {},\n'
    '  child: const Row(\n'
    '    mainAxisSize: MainAxisSize.min,\n'
    '    children: [\n'
    '      Radio(value: 0),\n'
    "      Text('Option 1'),\n"
    '      Radio(value: 1),\n'
    "      Text('Option 2'),\n"
    '    ],\n'
    '  ),\n'
    ')',
    constable: false,
  ),
  'ListTile': StandardTemplate(
    'ListTile(\n'
    '  leading: const Icon(Icons.circle),\n'
    "  title: const Text('Title'),\n"
    "  subtitle: const Text('Subtitle'),\n"
    '  onTap: () {},\n'
    ')',
    constable: false,
    needsWidth: true,
  ),
  'Card': StandardTemplate(
    'Card(\n'
    '  child: Padding(\n'
    '    padding: EdgeInsets.all(16),\n'
    "    child: Text('Card'),\n"
    '  ),\n'
    ')',
    constable: true,
  ),
  'Chip': StandardTemplate("Chip(label: Text('Chip'))", constable: true),
  'ExpansionTile': StandardTemplate(
    'ExpansionTile(\n'
    "  title: Text('Section'),\n"
    "  children: [ListTile(title: Text('Item'))],\n"
    ')',
    constable: true,
    needsWidth: true,
  ),
  // TabBar needs a TabController: DefaultTabController provides one without
  // any state in the user's class, and the TabBarView gets a fixed height so
  // it can sit in a Column or a list (a viewport needs a bounded height).
  'TabBar': StandardTemplate(
    'DefaultTabController(\n'
    '  length: 2,\n'
    '  child: Column(\n'
    '    mainAxisSize: MainAxisSize.min,\n'
    '    children: [\n'
    "      TabBar(tabs: [Tab(text: 'Tab 1'), Tab(text: 'Tab 2')]),\n"
    '      SizedBox(\n'
    '        height: 200,\n'
    '        child: TabBarView(\n'
    '          children: [\n'
    "            Center(child: Text('Tab 1')),\n"
    "            Center(child: Text('Tab 2')),\n"
    '          ],\n'
    '        ),\n'
    '      ),\n'
    '    ],\n'
    '  ),\n'
    ')',
    constable: true,
    needsWidth: true,
  ),
  'NavigationBar': StandardTemplate(
    'NavigationBar(\n'
    '  selectedIndex: 0,\n'
    '  onDestinationSelected: (index) {},\n'
    '  destinations: const [\n'
    "    NavigationDestination(icon: Icon(Icons.home), label: 'Home'),\n"
    "    NavigationDestination(icon: Icon(Icons.settings), label: 'Settings'),\n"
    '  ],\n'
    ')',
    constable: false,
    slot: 'bottomNavigationBar',
  ),
  'FloatingActionButton': StandardTemplate(
    'FloatingActionButton(\n'
    '  onPressed: () {},\n'
    '  child: const Icon(Icons.add),\n'
    ')',
    constable: false,
    slot: 'floatingActionButton',
  ),
};

/// Display names for refusals.
const _names = {
  'FloatingActionButton': 'a FloatingActionButton',
  'NavigationBar': 'a NavigationBar',
  'TabBar': 'a TabBar',
};

String _a(String template) => _names[template] ?? 'a $template';
String _capital(String s) => s[0].toUpperCase() + s.substring(1);

/// True when [list] (a `children:` list) is a constant context, where a
/// nested `const` is redundant and closures are not allowed.
bool isConstList(ListLiteral list) => list.constKeyword != null || list.inConstantContext;

/// The source for [template] inserted into [parentName]'s `children:` list.
/// Throws when the template does not belong there.
String standardSnippetForList(
  String template,
  String parentName,
  InstanceCreationExpression parent,
  ListLiteral list,
) {
  final t = standardTemplates[template]!;
  if (t.slot != null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      '${_capital(_a(template))} belongs to the whole screen, not in a $parentName. Select the Scaffold and insert it there.',
    );
  }
  var code = t.code;
  if (t.needsWidth) {
    if (parentName == 'Flex') {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        '${_capital(_a(template))} needs a set width, and this Flex may not give one. Insert it into a Column instead.',
      );
    }
    if (parentName == 'ListView' && _isHorizontalList(parent)) {
      throw EngineException(
        ErrorCode.unsupportedOperation,
        '${_capital(_a(template))} needs a set width, which a sideways ListView doesn\'t give. Insert it into a Column instead.',
      );
    }
    if (parentName == 'Row') {
      if (template == 'TabBar') {
        throw const EngineException(
          ErrorCode.unsupportedOperation,
          'Tabs need the full width, which a Row doesn\'t give. Insert them into a Column instead.',
        );
      }
      // A Row gives its children an unbounded width; Expanded bounds it.
      code = 'Expanded(\n  child: ${_indent(code)},\n)';
    }
  }
  final inConst = isConstList(list);
  if (!t.constable && inConst) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'The widgets here are marked `const`, and ${_a(template)} can\'t be. Remove the `const` before this list in the code, then try again.',
    );
  }
  return t.constable && !inConst ? 'const $code' : code;
}

/// The source for [template] as a Scaffold slot argument value.
String standardSnippetForScaffold(String template, InstanceCreationExpression scaffold) {
  final t = standardTemplates[template];
  if (t == null || t.slot == null) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'A Scaffold only takes a FloatingActionButton or a NavigationBar here. Select a Column or another widget inside it, then insert there.',
    );
  }
  if (scaffold.isConst || scaffold.inConstantContext) {
    throw EngineException(
      ErrorCode.unsupportedOperation,
      'This Scaffold is marked `const`, and ${_a(template)} can\'t be. Remove the `const` before it in the code, then try again.',
    );
  }
  return t.code;
}

bool _isHorizontalList(InstanceCreationExpression list) {
  for (final arg in list.argumentList.arguments) {
    if (arg is NamedArgument && arg.name.lexeme == 'scrollDirection') {
      final text = arg.argumentExpression.toSource();
      return text.endsWith('horizontal');
    }
  }
  return false;
}

String _indent(String code) => code.replaceAll('\n', '\n  ');

/// Leading whitespace of the line holding [offset].
String lineIndentOf(String content, int offset) {
  var start = offset;
  while (start > 0 && content[start - 1] != '\n') {
    start--;
  }
  var end = start;
  while (end < content.length && (content[end] == ' ' || content[end] == '\t')) {
    end++;
  }
  return content.substring(start, end);
}
