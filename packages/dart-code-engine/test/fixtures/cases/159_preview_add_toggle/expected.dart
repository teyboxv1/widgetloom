import 'package:flutter/material.dart';
import 'package:flutter/widget_previews.dart';

class Tag extends StatelessWidget {
  const Tag({super.key, required this.label, this.count = 0, this.selected = false, this.color, this.align = TextAlign.left, required this.onTap});
  final String label;
  final int count;
  final bool selected;
  final Color? color;
  final TextAlign align;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Text('$label $count', textAlign: align, style: TextStyle(color: color));
}

void _noop() {}

@Preview(group: 'Tag', name: 'Default')
Widget tagDefault() => Tag(label: 'New', onTap: _noop);

@Preview(group: 'Tag', name: 'Default, selected off')
Widget tagDefaultSelectedOff() =>
    Tag(label: 'New', onTap: _noop, selected: false);

@Preview(group: 'Tag', name: 'Default, selected on')
Widget tagDefaultSelectedOn() =>
    Tag(label: 'New', onTap: _noop, selected: true);

@Preview(group: 'Tag', name: 'Dark', size: Size(120, 40), brightness: Brightness.dark)
Widget tagDark() => Tag(label: 'Hot', count: 2, color: Color(0xFF112233), align: TextAlign.center, onTap: () {});
