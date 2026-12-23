import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      SizedBox(height: 8),
      for (final n in names) Text(n),
      SizedBox(height: 8),
      Text('New text'),
      Text('b'),
    ],
  );
}
