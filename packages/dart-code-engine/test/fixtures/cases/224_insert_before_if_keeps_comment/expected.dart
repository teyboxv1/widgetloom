import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      Text('New text'),
      // Only for admins.
      if (on) Text('admin'),
      Text('b'),
    ],
  );
}
