import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('b'),
      for (final n in names) Text(n),
      Text('a')
    ]
  );
}
