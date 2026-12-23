import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('b'),
      Text('a'),
      // Only for admins.
      if (on) Text('admin'),
    ],
  );
}
