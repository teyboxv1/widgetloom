import 'package:flutter/material.dart';

Widget chips(List<String> names) {
  return Column(
    children: [
      Row(children: [for (final n in names) Text(n)]),
      const Divider(),
    ],
  );
}
