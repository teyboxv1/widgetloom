import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      for (final n in names) Text(n), // one per name
      Text('New text'),
    ],
  );
}
