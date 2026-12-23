import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Row(
        children: [
          Text('a'), // moves
          Icon(Icons.add), // stays
        ],
      ),
      for (final n in names) Text(n),
      if (on) Text('on'),
    ],
  );
}
