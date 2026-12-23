import 'package:flutter/material.dart';

Widget list(bool more, List<String> names) => Column(
  children: [
    const Text('a'),
    const SizedBox(height: 8),
    if (more) const Text('b'),
    const SizedBox(height: 8),
    for (final n in names) Text(n),
  ],
);
