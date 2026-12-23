import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      for (final n in names) Text(n),
      Text('New text'),
      for (final n in names) Text('$n!'),
      Text('b'),
    ],
  );
}
