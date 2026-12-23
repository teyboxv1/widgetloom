import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Row(
        children: [
          Icon(Icons.add), // stays
        ],
      ),
      for (final n in names) Text(n),
      Text('a'), // moves
      if (on) Text('on'),
    ],
  );
}
