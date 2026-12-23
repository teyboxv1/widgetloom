import 'package:flutter/material.dart';

Widget list(List<String> names) => Column(
  children: [
    const Text('a'),
    const SizedBox(height: 8),
    for (final n in names) ...[Text(n), const SizedBox(height: 8)],
  ],
);
