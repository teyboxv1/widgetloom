import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      if (on)
        Text('yes')
      else ...[
        Text('no'),
        Text('never'),
      ],
      Text('New text'),
      Text('b'),
    ],
  );
}
