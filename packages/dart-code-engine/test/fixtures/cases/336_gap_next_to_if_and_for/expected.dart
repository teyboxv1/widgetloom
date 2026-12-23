import 'package:flutter/material.dart';

Widget list(bool more, List<String> names) => Column(
  spacing: 8,
  children: [
    const Text('a'),
    if (more) const Text('b'),
    for (final n in names) Text(n),
  ],
);
