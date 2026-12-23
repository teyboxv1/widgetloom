import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      Text('a'),
      ...[Text('x'), Text('y')],
      Text('b'),
    ],
  );
}
