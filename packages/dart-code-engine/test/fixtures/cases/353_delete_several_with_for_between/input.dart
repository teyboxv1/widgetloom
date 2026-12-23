import 'package:flutter/material.dart';

Widget list(List<String> names) => Column(
  children: [
    const Text('a'),
    for (final n in names) Text(n),
    const Text('b'),
  ],
);
