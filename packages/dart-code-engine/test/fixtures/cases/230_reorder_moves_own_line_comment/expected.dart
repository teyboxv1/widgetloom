import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      // All names.
      for (final n in names) Text(n), // one per name
      Text('a'), // first
      Text('b'),
    ],
  );
}
