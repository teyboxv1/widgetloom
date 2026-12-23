import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Row(children: [Text('a'), for (final n in names) Text(n), SizedBox(width: 16), ...names.map(Text.new), Text('b')]);
}
