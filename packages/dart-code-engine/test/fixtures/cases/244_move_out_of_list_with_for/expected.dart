import 'package:flutter/material.dart';

Widget list(bool on, List<String> names) {
  return Column(
    children: [
      SizedBox(height: 40, child: Text('a')),
      for (final n in names) Text(n),
    ],
  );
}
